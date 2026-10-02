// État d'une séance (course, qualifications, essais) : voitures, départ, chronométrage,
// DRS, pénalités, stands, dégâts, collisions, aides au pilotage.
// Maths pures : ce module tourne aussi sans affichage (tools/check.mjs).

import { CAR, COMPOUNDS, DIFFS, DRIVERS, gripWear } from './config.js';
import { SURF } from './track.js';
import { computeProfile } from './line.js';
import { createCar, stepCar, steerLimit, TYRE_T0 } from './physics.js';
import { stepAI, refreshProfile, startCompound } from './ai.js';
import { brakeRoom, laneSteer, targetSpeed } from './autopilot.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const MARK = 50;          // un repère de chronométrage tous les 50 m
const QUALIF_LAPS = 3;    // tours chronométrés en qualifications

// adhérence et résistance au roulement par revêtement
const GRIP = { [SURF.ROAD]: 1, [SURF.KERB]: 0.96, [SURF.GRASS]: 0.38, [SURF.GRAVEL]: 0.32, [SURF.PIT]: 1 };
const DRAG = { [SURF.ROAD]: 0, [SURF.KERB]: 0, [SURF.GRASS]: 0.07, [SURF.GRAVEL]: 0.4, [SURF.PIT]: 0 };

function baseCar(id, nom, code, team) {
  return {
    id, nom, code, team, isPlayer: false,
    s: 0, d: 0, x: 0, z: 0, psi: 0, v: 0, steer: 0, acc: 0,
    lap: 0, progress: 0, pos: 0, M: -1, markT: null, gap: 0, lapsDown: 0,
    compound: 'M', wear: 0, fuel: 0, pitStops: 0, inPit: false,
    finished: false, finishTime: 0, finishIdx: -1, penalty: 0,
    lapStart: 0, lastLap: 0, bestLap: 0,
    drsOk: [false, false], drs: false, tow: 0, braking: false,
  };
}

// Réglages d'un pilote IA pour une difficulté donnée (identiques en qualifications et en course)
export function aiSetup(k, diff, rand) {
  const D = DIFFS[diff], team = Math.floor(k / 2);
  return {
    team,
    skill: D.mu * (1 - 0.006 * team + (rand() - 0.5) * 0.012),
    pf: D.pf * (1 - 0.003 * team),
  };
}

// opts : { mode: 'course' | 'qualif' | 'essais', laps, diff, grid, gridOrder, compound, team, code,
//          tc, abs, auto, brakeAssist, steerAssist }
// gridOrder : identifiants dans l'ordre de la grille (0 = joueur) ; sinon le joueur part en position `grid`.
export function createRace(T, line, opts, rand = Math.random) {
  const race = opts.mode === 'course';
  const R = {
    T, line, mode: opts.mode, laps: race ? opts.laps : opts.mode === 'qualif' ? QUALIF_LAPS : 999,
    phase: race ? 'grille' : 'course',
    pre: 0, goAt: 1.5 + 5 * 0.9 + 0.7 + rand() * 1.6, lights: 0,
    time: 0, cars: [], order: [], events: [], player: null, board: [],
    leaderDone: false, finishCount: 0, results: null,
    zones: T.drs.map(z => ({ ...z, lastT: -99, lastCar: null })),
  };
  const nMarks = Math.ceil((R.laps === 999 ? 400 : R.laps + 3) * T.length / MARK);

  // --- joueur
  const P = baseCar(0, 'Vous', opts.code || 'MOI', opts.team);
  P.isPlayer = true;
  P.phys = createCar();
  P.phys.compound = P.compound = opts.mode === 'qualif' ? 'S' : opts.compound;
  P.phys.fuel = race ? opts.laps * 1.75 + 3 : opts.mode === 'qualif' ? 8 : 25;
  P.phys.tc = opts.tc; P.phys.abs = opts.abs; P.phys.auto = opts.auto;
  P.brakeAssist = !!opts.brakeAssist; P.steerAssist = !!opts.steerAssist;
  P.next = P.compound;
  P.warnings = 0; P.lapValid = true; P.offT = 0; P.onT = 0; P.offFlag = false;
  P.hold = 0; P.pitDone = false; P.drsAvail = false; P.jump = false; P.hit = 0;
  P.box = false; P.pitAuto = false; P.repair = false; P.served = false;
  P.boxS = T.boxS(opts.team);
  R.player = P;
  refreshPlayerProfile(R);

  // --- IA
  const ais = [];
  DRIVERS.forEach(([nom, code], k) => {
    if (k === opts.team * 2) return; // le joueur prend ce baquet
    const set = aiSetup(k, opts.diff ?? 1, rand);
    if (!race) {
      // hors course, les adversaires n'existent que par leur chrono de référence
      if (opts.mode === 'qualif') {
        const lap = computeProfile(T, line, { mu: COMPOUNDS.S.mu * set.skill, mass: CAR.mass + 6, pf: set.pf }).lap;
        R.board.push({ id: k + 1, nom, code, team: set.team, time: lap * (1 + rand() * 0.004) });
      }
      return;
    }
    const a = baseCar(k + 1, nom, code, set.team);
    a.skill = set.skill; a.pf = set.pf;
    a.rnd = rand();
    a.wait = 0.18 + rand() * 0.3;
    a.run = 0; a.ot = null; a.cool = false;
    a.pit = { state: 0, timer: 0, checked: false };
    a.boxS = T.boxS(set.team);
    a.compound = startCompound(T, opts.laps, rand());
    a.fuel = opts.laps * 1.6 + 3;
    a.rank = k + rand() * 3.5; // ordre de grille par défaut : hiérarchie légèrement bousculée
    ais.push(a);
  });

  let grid;
  if (race && opts.gridOrder) {
    const byId = new Map(ais.map(a => [a.id, a]));
    byId.set(0, P);
    grid = opts.gridOrder.map(id => byId.get(id)).filter(Boolean);
    for (const c of [P, ...ais]) if (!grid.includes(c)) grid.push(c);
  } else {
    ais.sort((p, q) => p.rank - q.rank);
    grid = ais.slice();
    grid.splice(clamp((opts.grid || 1) - 1, 0, grid.length), 0, P);
  }
  grid.forEach((c, k) => {
    // hors course, on s'élance d'assez loin pour aborder la ligne à bonne vitesse
    const g = race ? T.gridSlot(k) : { s: T.wrap(-260), d: 0 };
    const p = T.posAt(g.s, g.d);
    c.s = g.s; c.d = g.d; c.x = p.x; c.z = p.z; c.psi = p.psi;
    c.gridD = g.d; c.pos = k + 1;
    c.lap = 0; c.progress = c.s - T.length;
    c.markT = new Float32Array(nMarks);
    if (!c.isPlayer) refreshProfile(c, T, line);
    R.cars.push(c);
  });
  P.phys.x = P.x; P.phys.z = P.z; P.phys.psi = P.psi;
  P.loc = T.locate(P.x, P.z, -1);
  P.gridX = P.x; P.gridZ = P.z;
  R.order = R.cars.slice();
  return R;
}

// Profil de vitesse servant aux aides du joueur, selon l'état de ses pneus
function refreshPlayerProfile(R) {
  const P = R.player, c = P.phys;
  const w = (c.wear[0] + c.wear[1] + c.wear[2] + c.wear[3]) / 4;
  const mu = COMPOUNDS[c.compound].mu * gripWear(w) * (1 - 0.25 * c.dmg.fw);
  P.prof = computeProfile(R.T, R.line, { mu, mass: CAR.mass + c.fuel }).vlim;
}

function crossed(T, s0, s1, mark) {
  if (T.delta(s0, s1) <= 0) return false;
  return s0 <= s1 ? mark > s0 && mark <= s1 : mark > s0 || mark <= s1;
}

function say(R, text, kind = 'info') { R.events.push({ type: 'msg', text, kind }); }

// Remet la voiture du joueur au milieu de la piste, à l'arrêt
export function resetPlayer(R) {
  const P = R.player, c = P.phys, T = R.T;
  const d = P.inPit ? T.ps * T.pit.laneD : 0;
  const p = T.posAt(P.s, d);
  c.x = p.x; c.z = p.z; c.psi = p.psi;
  c.vx = c.vy = c.r = 0; c.steer = 0; c.reverse = false; c.gear = 1;
  P.loc = T.locate(c.x, c.z, -1);
}

// Classement : les arrivés d'abord, puis par distance parcourue
function sortOrder(R) {
  R.order.sort((a, b) => {
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    if (a.finished) return a.finishIdx - b.finishIdx;
    return b.progress - a.progress;
  });
  const lead = R.order[0];
  R.order.forEach((c, k) => {
    c.pos = k + 1;
    if (c === lead || c.M < 0) { c.gap = 0; c.lapsDown = 0; return; }
    c.lapsDown = Math.floor((lead.progress - c.progress) / R.T.length);
    const tl = lead.markT[c.M];
    if (tl > 0 && c.markT[c.M] >= tl) c.gap = c.markT[c.M] - tl;
  });
}

// Suivi commun à toutes les voitures après un déplacement de s0 vers c.s
function follow(R, c, s0) {
  const T = R.T, L = T.length, ds = T.delta(s0, c.s);
  if (ds > 0 && s0 > L / 2 && c.s < L / 2) {
    c.lap++;
    if (c.lap > 1) {
      const t = R.time - c.lapStart;
      c.lastLap = t;
      const valid = !c.isPlayer || c.lapValid;
      if (valid && (!c.bestLap || t < c.bestLap)) { c.bestLap = t; if (c.isPlayer) R.events.push({ type: 'best', t }); }
      if (c.isPlayer) R.events.push({ type: 'lap', t, valid });
    }
    c.lapStart = R.time;
    if (c.isPlayer) { c.lapValid = true; refreshPlayerProfile(R); }
    else refreshProfile(c, T, R.line);
    if (R.mode === 'course' && !c.finished && (c.lap > R.laps || R.leaderDone)) {
      c.finished = true;
      c.finishTime = R.time;
      c.finishIdx = R.finishCount++;
      if (!R.leaderDone) { R.leaderDone = true; R.events.push({ type: 'flag' }); }
      if (!c.isPlayer) c.cool = true;
    }
    if (R.mode === 'qualif' && c.lap > R.laps) c.finished = true;
  } else if (ds < 0 && s0 < L / 2 && c.s > L / 2) c.lap--;
  c.progress = (c.lap - 1) * L + c.s;

  const M = Math.floor(c.progress / MARK);
  if (M > c.M && M < c.markT.length) { c.M = M; c.markT[M] = Math.max(R.time, 0.001); }

  // DRS : à moins d'une seconde de la voiture précédente au point de détection
  R.zones.forEach((zn, k) => {
    if (crossed(T, s0, c.s, zn.detect)) {
      c.drsOk[k] = R.mode !== 'course' || (c.progress > L * 0.85 && zn.lastCar !== c && R.time - zn.lastT < 1.0);
      zn.lastT = R.time; zn.lastCar = c;
    }
    if (c.drsOk[k] && crossed(T, s0, c.s, zn.end)) c.drsOk[k] = false;
  });
  const can = R.zones.some((zn, k) => c.drsOk[k] && T.inZone(c.s, zn));
  if (c.isPlayer) { c.drsAvail = can && !c.inPit; if (!c.drsAvail) c.phys.drs = false; c.drs = c.phys.drs; }
  else c.drs = can && !c.braking && !c.inPit;
}

function towing(R) {
  const T = R.T;
  for (const a of R.cars) {
    let best = 0;
    for (const b of R.cars) {
      if (a === b) continue;
      const ds = T.delta(a.s, b.s);
      if (ds > 3 && ds < 60 && Math.abs(b.d - a.d) < 1.6) best = Math.max(best, (1 - ds / 60) * clamp(a.v / 50, 0, 1));
    }
    a.tow = best;
  }
}

function worldVel(c) {
  const cp = Math.cos(c.psi), sp = Math.sin(c.psi);
  return [cp * c.vx - sp * c.vy, sp * c.vx + cp * c.vy];
}
function setWorldVel(c, wx, wz) {
  const cp = Math.cos(c.psi), sp = Math.sin(c.psi);
  c.vx = cp * wx + sp * wz; c.vy = -sp * wx + cp * wz;
}

// Dégâts après un choc de force `f` (m/s). where : 1 avant, -1 arrière, 0 flanc ; side : -1 gauche, 1 droite.
function damage(R, P, f, where, side) {
  const D = P.phys.dmg, before = D.fw;
  if (where > 0 && f > 4.5) D.fw = Math.min(1, D.fw + (f - 4.5) / 13);
  if (where < 0 && f > 6) D.rw = Math.min(1, D.rw + (f - 6) / 18);
  if (f > 10) D.susp = clamp(D.susp + side * (f - 10) / 14, -1, 1);
  if (f > 17 && D.punct < 0) {
    D.punct = (where < 0 ? 2 : 0) + (side > 0 ? 1 : 0);
    say(R, 'Crevaison ! Rentrez aux stands', 'bad');
  }
  // gros choc : le moteur encaisse (perte de puissance, fumée, jusqu'à l'abandon)
  const eng0 = D.engine;
  if (f > 14) D.engine = Math.min(1, D.engine + (f - 14) / 22);
  if (D.fw >= 0.35 && before < 0.35) { say(R, 'Aileron avant endommagé', 'bad'); R.events.push({ type: 'debris', n: 8 }); }
  if (D.fw >= 0.8 && before < 0.8) { say(R, 'Aileron avant arraché !', 'bad'); R.events.push({ type: 'debris', n: 16 }); }
  if (D.engine >= 0.3 && eng0 < 0.3) say(R, 'Moteur touché : perte de puissance', 'bad');
  if (D.engine >= 1 && eng0 < 1) { say(R, 'Moteur cassé : abandon', 'bad'); P.dnf = true; }
  if (D.fw !== before) refreshPlayerProfile(R);
}

// Rails et muret des stands
function walls(R, P) {
  const T = R.T, c = P.phys;
  const loc = T.locate(c.x, c.z, P.loc.i), i = loc.i, d = loc.d;
  const limR = T.right[i] - 1, limL = -(T.left[i] - 1);
  let push = 0;
  if (d > limR) push = limR - d; else if (d < limL) push = limL - d;
  const rs = T.rel(loc.s);
  const PIT = T.pit, u = d * T.ps; // u : distance latérale comptée vers les stands
  if (!push && rs > PIT.wall0 && rs < PIT.wall1 && Math.abs(u - PIT.wallD) < 1.5) {
    push = ((u < PIT.wallD ? PIT.wallD - 1.5 : PIT.wallD + 1.5) - u) * T.ps;
  }
  if (push) {
    c.x += T.nx[i] * push; c.z += T.nz[i] * push;
    let [wx, wz] = worldVel(c);
    const dir = Math.sign(push);
    const vn = -(wx * T.nx[i] + wz * T.nz[i]) * dir; // vitesse vers le mur
    if (vn > 0) {
      wx += T.nx[i] * dir * vn * 1.25; wz += T.nz[i] * dir * vn * 1.25;
      const f = Math.max(0.55, 1 - vn * 0.05);
      setWorldVel(c, wx * f, wz * f);
      c.r *= 0.5;
      if (vn > 2) {
        P.hit = Math.max(P.hit, vn);
        R.events.push({ type: 'hit', force: vn, x: c.x - T.nx[i] * dir, z: c.z - T.nz[i] * dir });
        // l'avant ou l'arrière touche selon l'orientation de la voiture par rapport au mur
        const into = -(Math.cos(c.psi) * T.nx[i] + Math.sin(c.psi) * T.nz[i]) * dir;
        const side = Math.sign((-Math.sin(c.psi) * T.nx[i] + Math.cos(c.psi) * T.nz[i]) * -dir) || 1;
        damage(R, P, vn, into > 0.25 ? 1 : into < -0.25 ? -1 : 0, side);
      }
    }
    P.loc = T.locate(c.x, c.z, i);
  } else P.loc = loc;
}

// Contacts joueur ↔ IA : deux cercles par voiture
function contacts(R, P) {
  const c = P.phys;
  for (const b of R.cars) {
    if (b === P) continue;
    if ((c.x - b.x) ** 2 + (c.z - b.z) ** 2 > 49) continue;
    const bcx = Math.cos(b.psi), bsz = Math.sin(b.psi);
    for (const oa of [-1.5, 1.5]) for (const ob of [-1.5, 1.5]) {
      const cp = Math.cos(c.psi), sp = Math.sin(c.psi);
      const ex = c.x + cp * oa - (b.x + bcx * ob), ez = c.z + sp * oa - (b.z + bsz * ob);
      const dist = Math.hypot(ex, ez);
      if (dist >= 1.9 || dist < 1e-3) continue;
      const nx = ex / dist, nz = ez / dist;
      c.x += nx * (1.9 - dist); c.z += nz * (1.9 - dist);
      const [wx, wz] = worldVel(c);
      const rel = (wx - bcx * b.v) * nx + (wz - bsz * b.v) * nz;
      if (rel < 0) {
        const j = -rel * 1.2;
        setWorldVel(c, wx + nx * j * 0.65, wz + nz * j * 0.65);
        b.v = Math.max(0, b.v - (bcx * nx + bsz * nz) * j * 0.35);
        const cross = cp * nz - sp * nx;
        c.r += oa * cross * j * 0.22;
        if (j > 1.5) {
          P.hit = Math.max(P.hit, j);
          R.events.push({ type: 'hit', force: j, x: c.x - nx, z: c.z - nz });
          damage(R, P, j * 1.3, Math.sign(oa), cross > 0 ? -1 : 1);
        }
      }
    }
  }
}

function playerRules(R, P, dt) {
  const T = R.T, c = P.phys, loc = P.loc, rs = T.rel(loc.s), PIT = T.pit, HW = T.hw;
  const was = P.inPit;
  P.inPit = rs > PIT.in0 && rs < PIT.out1 && loc.d * T.ps > PIT.wallD + 0.5;
  if (was && !P.inPit) P.pitDone = false;

  // arrêt au box : pneus neufs, et remplacement de l'aileron s'il est abîmé
  if (P.inPit && !P.pitDone && P.hold <= 0 && c.speed < 0.8 && Math.abs(rs - P.boxS) < 5.5 && loc.d * T.ps > 13.5 && R.phase === 'course') {
    P.repair = c.dmg.fw > 0.15 || c.dmg.rw > 0.3;
    P.hold = 2.3 + Math.random() * 0.9 + (P.repair ? 5 : 0);
    P.pitDone = true;
    R.events.push({ type: 'pit', t: P.hold, repair: P.repair });
  }

  // pneu usé jusqu'à la corde : il finit par crever
  if (c.dmg.punct < 0) {
    const w = c.wear.findIndex(x => x >= 0.999);
    if (w >= 0) { c.dmg.punct = w; say(R, 'Pneu à la corde : crevaison !', 'bad'); }
  }

  // limites de piste : les quatre roues au-delà de la ligne blanche
  const inner = T.surface(loc.i, loc.d - Math.sign(loc.d));
  const off = (inner === SURF.GRASS || inner === SURF.GRAVEL) && Math.abs(loc.d) > HW + 1;
  if (off && c.speed > 12) {
    P.offT += dt; P.onT = 0;
    if (P.offT > 0.3 && !P.offFlag) {
      P.offFlag = true;
      if (P.lapValid && P.lap >= 1) {
        P.lapValid = false;
        if (R.mode === 'course' && R.phase === 'course') {
          P.warnings++;
          if (P.warnings >= 3) { P.penalty += 5; say(R, 'Limites de piste : +5 s de pénalité', 'bad'); }
          else say(R, `Limites de piste — avertissement ${P.warnings}/3`, 'warn');
        } else say(R, 'Limites de piste — tour annulé', 'warn');
      }
    }
  } else {
    P.onT += dt;
    if (P.onT > 1) { P.offT = 0; P.offFlag = false; }
  }
}

// Direction vers un point visé devant la voiture (poursuite pure), ramenée dans -1..1
function pursuit(c, tx, tz) {
  const dx = tx - c.x, dz = tz - c.z;
  let ang = Math.atan2(dz, dx) - c.psi;
  while (ang > Math.PI) ang -= 2 * Math.PI;
  while (ang < -Math.PI) ang += 2 * Math.PI;
  const delta = Math.atan(2 * CAR.L * Math.sin(ang) / Math.max(1, Math.hypot(dx, dz)));
  return clamp(delta / steerLimit(c.speed, COMPOUNDS[c.compound].mu, CAR.mass + c.fuel), -1, 1);
}

const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Décalage latéral visé pendant la traversée automatique des stands
function pitPathD(R, P, rs) {
  const T = R.T, PIT = T.pit, ps = T.ps, HW = T.hw;
  const lineU = R.line.off[T.idx(T.wrap(rs))] * ps; // u : distance comptée vers les stands
  const served = P.served;
  let u;
  if (rs < PIT.in0 - 50) u = lineU;
  else if (rs < PIT.in0 + 15) u = lineU + (HW - 1.2 - lineU) * smooth(PIT.in0 - 50, PIT.in0 + 15, rs);
  else if (rs < PIT.in1 + 10) u = HW - 1.2 + (PIT.laneD - HW + 1.2) * smooth(PIT.in0 + 15, PIT.in1 + 10, rs);
  else if (!served) u = PIT.laneD + (PIT.boxD - PIT.laneD) * smooth(P.boxS - 30, P.boxS - 8, rs);
  else if (rs < PIT.out0) u = PIT.boxD + (PIT.laneD - PIT.boxD) * smooth(P.boxS + 2, P.boxS + 22, rs);
  else u = PIT.laneD + (lineU - PIT.laneD) * smooth(PIT.out0, PIT.out1 + 20, rs);
  return u * ps;
}

// Commandes du pilotage automatique dans les stands
function pitPilot(R, P) {
  const T = R.T, c = P.phys, rs = T.rel(P.s), PIT = T.pit;
  const Ld = 7 + 0.35 * c.speed, rt = rs + Ld;
  const tgt = T.posAt(T.wrap(rt), pitPathD(R, P, rt));
  const served = P.served;
  let vT = 95;
  const toEntry = PIT.in0 + 18 - rs;
  if (!served) {
    if (toEntry > 0) vT = Math.min(P.prof[P.loc.i] * 0.9, Math.sqrt(PIT.limit ** 2 + 2 * 18 * toEntry));
    else vT = Math.min(PIT.limit, Math.sqrt(2 * 5 * Math.max(0, P.boxS - rs - 0.4)));
  }
  return {
    steer: pursuit(c, tgt.x, tgt.z), analog: true,
    throttle: c.speed < vT - 0.3 ? 1 : 0,
    brake: c.speed > vT + 0.5 ? clamp((c.speed - vT) * 0.5, 0.1, brakeRoom(c)) : 0,
  };
}

// inp : { steer, throttle, brake, analog, boost, drs, up, down, tyre, reset, box } (les six derniers sont des impulsions)
export function updateRace(R, dt, inp) {
  const T = R.T, P = R.player, c = P.phys, PIT = T.pit, HW = T.hw;

  if (R.phase === 'grille') {
    R.pre += dt;
    R.lights = clamp(Math.floor((R.pre - 1.5) / 0.9) + 1, 0, 5);
    if (R.pre >= R.goAt) {
      R.phase = 'course'; R.lights = 0; R.time = 0;
      R.events.push({ type: 'go' });
    } else if (!P.jump && Math.hypot(c.x - P.gridX, c.z - P.gridZ) > 0.7) {
      P.jump = true; P.penalty += 5;
      say(R, 'Départ anticipé : +5 s de pénalité', 'bad');
    }
  } else R.time += dt;

  // --- impulsions du joueur
  if (inp.tyre && COMPOUNDS[inp.tyre]) { P.next = inp.tyre; say(R, `Prochain train : ${COMPOUNDS[inp.tyre].nom}`); }
  if (inp.box && R.mode !== 'qualif' && !P.pitAuto) {
    P.box = !P.box;
    say(R, P.box ? 'Arrêt demandé : entrée des stands automatique' : 'Arrêt annulé', P.box ? 'good' : 'info');
  }
  if (inp.drs && P.drsAvail && c.brake < 0.05) c.drs = !c.drs;
  if (!c.auto && !c.reverse) {
    if (inp.up && c.gear < 8) { c.gear++; c.shiftT = 0.045; }
    if (inp.down && c.gear > 1 && c.vx / CAR.gearV[c.gear - 2] * CAR.rpmMax < CAR.rpmMax + 300) { c.gear--; c.shiftT = 0.045; }
  }
  if (inp.reset && P.hold <= 0) { resetPlayer(R); P.pitAuto = false; }

  // --- voiture du joueur
  const s0 = P.s, rs0 = T.rel(P.s);
  if (P.box && !P.pitAuto && rs0 > PIT.in0 - 170 && rs0 < PIT.in0 - 20 && Math.abs(P.d) < HW + 2 && R.phase === 'course') P.pitAuto = true;
  // on rend la main une fois revenu sur la trajectoire, après la sortie des stands
  if (P.pitAuto && rs0 > PIT.out1 + 20 && rs0 < PIT.out1 + 200 && (Math.abs(P.d - R.line.off[P.loc.i]) < 1.5 || rs0 > PIT.out1 + 120)) { P.pitAuto = false; P.box = false; }
  if (!P.pitAuto) P.served = false;

  if (P.hold > 0) {
    c.vx = c.vy = c.r = 0; c.throttle = 0; c.brake = 1;
    P.hold -= dt;
    if (P.hold <= 0) {
      c.compound = P.compound = P.next;
      c.wear = [0, 0, 0, 0];
      c.temp = [TYRE_T0, TYRE_T0, TYRE_T0, TYRE_T0];
      c.dmg.punct = -1;
      if (P.repair) { c.dmg.fw = 0; c.dmg.rw = 0; } // le moteur et la suspension ne se réparent pas en course
      P.pitStops++;
      P.served = true;
      refreshPlayerProfile(R);
      say(R, `Pneus ${COMPOUNDS[P.next].nom.toLowerCase()}s montés — allez !`, 'good');
    }
  } else {
    const sa = T.surface(P.loc.i, P.loc.d - 0.8), sb = T.surface(P.loc.i, P.loc.d + 0.8);
    const li = P.loc.i;
    const env = {
      grip: (GRIP[sa] + GRIP[sb]) / 2,
      drag: (DRAG[sa] + DRAG[sb]) / 2,
      tow: P.tow,
      limit: P.inPit ? PIT.limit : 0,
      slope: T.slope[li] * Math.cos(c.psi - T.psi[li]),
      kv: T.kv[li],
      air: T.air,
    };
    P.surf = Math.max(sa, sb);
    let ctl = inp;
    if (R.phase === 'fini') ctl = { steer: inp.steer, throttle: 0, brake: 0.35, analog: inp.analog };
    else if (P.pitAuto) ctl = pitPilot(R, P);
    else if ((P.brakeAssist || P.steerAssist) && R.phase !== 'grille') {
      ctl = { ...inp };
      if (P.steerAssist && c.speed > 8) {
        // la voiture est attirée vers la trajectoire ; le pilote garde la main
        // dès que le pilote braque, l'aide s'efface : elle ne lutte jamais contre lui
        // après un coup de volant, elle repart de la voie choisie et rejoint la trajectoire en douceur
        P.freeT = Math.abs(inp.steer) > 0.05 ? 0 : (P.freeT || 0) + dt;
        const auto = laneSteer(R, Math.min(1, P.freeT / 1.5));
        ctl.steer = clamp(inp.steer + auto * Math.max(0, 1 - 2.5 * Math.abs(inp.steer)), -1, 1);
        ctl.analog = true;
      }
      if (P.brakeAssist) {
        const vT = targetSpeed(R, P.prof, 0.87);
        if (c.speed > vT + 0.2) { ctl.brake = Math.max(inp.brake, clamp((c.speed - vT) * 0.8, 0, brakeRoom(c))); ctl.throttle = 0; ctl.analog = true; }
      }
    }
    // frein tout-ou-rien (écran, clavier) avec ABS : on garde de quoi tourner en freinant dans un virage
    if (!ctl.analog && c.abs && ctl.brake > 0 && !P.pitAuto) ctl = { ...ctl, brake: Math.min(ctl.brake, Math.max(0.45, brakeRoom(c))) };
    const nSub = Math.max(1, Math.ceil(dt / (1 / 240)));
    for (let k = 0; k < nSub; k++) stepCar(c, ctl, dt / nSub, env);
  }
  P.hit = 0;
  walls(R, P);
  contacts(R, P);
  P.loc = T.locate(c.x, c.z, P.loc.i);
  P.s = P.loc.s; P.d = P.loc.d; P.x = c.x; P.z = c.z; P.psi = c.psi; P.steer = c.steer;
  const [wx, wz] = worldVel(c);
  P.v = wx * T.tx[P.loc.i] + wz * T.tz[P.loc.i];
  P.wear = (c.wear[0] + c.wear[1] + c.wear[2] + c.wear[3]) / 4;
  P.fuel = c.fuel; P.braking = c.brake > 0.1; P.acc = c.axf;
  // repère de freinage : la vitesse dépasse ce que permet le virage qui arrive (un peu en avance)
  P.cue = !P.inPit && !P.pitAuto && c.speed > 25 && c.brake < 0.3 && c.speed > P.prof[T.idx(P.s + c.speed * 0.35)] * 0.93;
  playerRules(R, P, dt);
  follow(R, P, s0);

  // --- IA
  if (R.phase !== 'grille') {
    for (const a of R.cars) {
      if (a.isPlayer) continue;
      const sa = a.s;
      stepAI(a, dt, R);
      follow(R, a, sa);
    }
  }
  towing(R);
  sortOrder(R);

  if ((P.finished && R.phase === 'course') || (P.dnf && R.phase !== 'fini')) endSession(R);
}

// Termine la séance (arrivée, fin des qualifications, ou abandon depuis le menu pause)
export function endSession(R) {
  if (R.phase === 'fini') return;
  R.phase = 'fini';
  R.results = R.mode === 'course' ? classify(R) : R.mode === 'qualif' ? qualifBoard(R) : null;
}

// Feuille des temps des qualifications, joueur compris
export function qualifBoard(R) {
  const P = R.player;
  const rows = R.board.map(b => ({ ...b, isPlayer: false }));
  rows.push({ id: 0, nom: 'Vous', code: P.code, team: P.team, time: P.bestLap || 0, isPlayer: true });
  rows.sort((a, b) => (a.time || 1e9) - (b.time || 1e9));
  rows.forEach((r, k) => { r.pos = k + 1; r.gap = r.time ? r.time - rows[0].time : 0; });
  return rows;
}

// Classement final au moment où le joueur passe la ligne ; les voitures encore
// en piste sont estimées d'après leur retard.
export function classify(R) {
  const lead = R.order[0];
  const rows = R.cars.map(c => {
    let total;
    if (c.finished) total = c.finishTime + c.penalty;
    else total = R.time + Math.max(0, lead.progress - c.progress) / 55 + c.penalty;
    if (c.dnf) total = Infinity;
    return { id: c.id, nom: c.nom, code: c.code, team: c.team, isPlayer: c.isPlayer, total, best: c.bestLap, stops: c.pitStops, dnf: !!c.dnf };
  });
  rows.sort((a, b) => a.total - b.total);
  const fastest = Math.min(...rows.map(r => r.best || Infinity));
  rows.forEach((r, k) => { r.pos = k + 1; r.gap = r.total - rows[0].total; r.fastest = r.best === fastest; });
  return rows;
}
