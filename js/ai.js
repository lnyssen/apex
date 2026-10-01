// Pilotes IA : ils roulent « sur rails » en coordonnées circuit (s, d), à la vitesse
// du profil calculé pour leur adhérence, avec dépassements, aspiration, DRS et arrêts aux stands.

import { CAR, G, RHO, COMPOUNDS, WEAR_BASE, AERO_EFF, gripWear } from './config.js';
import { computeProfile } from './line.js';

const KD = 0.5 * RHO * CAR.cdA, KL = 0.5 * RHO * CAR.clA * AERO_EFF;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function refreshProfile(a, T, line) {
  a.mu = COMPOUNDS[a.compound].mu * gripWear(a.wear) * a.skill;
  a.prof = computeProfile(T, line, { mu: a.mu, mass: CAR.mass + a.fuel, pf: a.pf }).vlim;
}

// Usure par tour d'un composé pour l'IA
export const wearPerLap = (T, comp) => WEAR_BASE * COMPOUNDS[comp].usure * T.length * 1.05;

// Meilleur composé pour finir la course sans s'arrêter, sinon le plus endurant
function pickCompound(T, lapsLeft) {
  for (const c of ['S', 'M', 'H']) if (wearPerLap(T, c) * lapsLeft < 0.72) return c;
  return lapsLeft > 14 ? 'H' : 'M';
}

export function startCompound(T, laps, rnd) {
  const best = pickCompound(T, laps);
  if (best === 'S' && rnd < 0.25) return 'M';
  if (best === 'M' && rnd < 0.3) return 'H';
  if (best === 'M' && rnd > 0.8 && laps > 7) return 'S';
  return best;
}

export function stepAI(a, dt, R) {
  const T = R.T, line = R.line;
  if (a.wait > 0) { a.wait -= dt; return; } // temps de réaction au départ
  const i = T.idx(a.s), rs = T.rel(a.s), pit = a.pit, PIT = T.pit, ps = T.ps, HW = T.hw;
  const m = CAR.mass + a.fuel;
  const lineD = line.off[i];
  let dT = lineD, vT = a.prof[i], latRate = 3.2;

  // départ : on quitte sa place de grille pour rejoindre la trajectoire
  if (a.run < 260) dT = a.gridD + (lineD - a.gridD) * clamp((a.run - 60) / 200, 0, 1);

  // --- décision d'arrêt, prise avant l'entrée des stands
  if (pit.state === 0 && !pit.checked && rs > -480 && rs < -330) {
    pit.checked = true;
    const left = R.laps - a.lap;
    if (R.mode === 'course' && left >= 2 && !R.leaderDone && a.wear > 0.66) pit.state = 1;
  }
  if (rs > 0 && rs < 100) pit.checked = false;

  // --- voie des stands
  if (pit.state === 1) {            // approche et entrée
    dT = ps * (rs < PIT.in0 ? HW - 1.5 : PIT.laneD); latRate = 7;
    const dist = PIT.in0 + 20 - rs;
    vT = Math.min(vT, dist > 0 ? Math.sqrt(PIT.limit ** 2 + 2 * 22 * dist) : PIT.limit);
    if (rs > PIT.in1) pit.state = 2;
  } else if (pit.state === 2) {     // jusqu'au box
    const db = a.boxS - rs;
    dT = ps * (db < 24 ? PIT.boxD : PIT.laneD); latRate = 5;
    vT = Math.min(PIT.limit, Math.sqrt(2 * 7 * Math.max(0, db)) + 0.4);
    if (db < 0.6) { pit.state = 3; pit.timer = 2.2 + a.rnd * 1.3; a.v = 0; }
  } else if (pit.state === 3) {     // changement de pneus
    a.v = 0;
    pit.timer -= dt;
    if (pit.timer <= 0) {
      a.compound = pickCompound(T, R.laps - a.lap + 1);
      a.wear = 0; a.pitStops++;
      refreshProfile(a, T, line);
      pit.state = 4;
    }
    return;
  } else if (pit.state === 4) {     // sortie
    latRate = 5;
    if (rs < PIT.out0 && rs > PIT.in0) dT = ps * PIT.laneD;
    if (rs < PIT.out1 - 25 && rs > PIT.in0) vT = PIT.limit; else pit.state = 0;
  }
  a.inPit = pit.state !== 0;

  // --- trafic
  let vCap = Infinity, blocker = null, bds = 1e9;
  let dMin = -(HW - 1.2), dMax = HW - 1.2;
  const look = 10 + a.v * 0.7;
  for (const b of R.cars) {
    if (b === a) continue;
    const ds = T.delta(a.s, b.s), lat = b.d - a.d;
    if (ds > 0 && ds < look && Math.abs(lat) < 2.0) {
      vCap = Math.min(vCap, Math.max(0, b.v) + (ds - 7.5) * 1.3);
      if (ds < bds) { bds = ds; blocker = b; }
    }
    if (Math.abs(ds) < 7.2 && Math.abs(lat) < 2.6) {
      if (lat > 0) dMax = Math.min(dMax, b.d - 2.4); else dMin = Math.max(dMin, b.d + 2.4);
    }
  }
  if (pit.state === 0) {
    if (a.ot && (R.time > a.ot.until || T.delta(a.s, a.ot.car.s) < -9 || a.ot.car.inPit)) a.ot = null;
    if (!a.ot && blocker && !blocker.inPit && bds < 28 && vT > blocker.v + 1.5 && a.run > 120) {
      const room = sd => Math.abs(blocker.d + sd * 2.7) <= HW - 1.2;
      let side = blocker.d > 0 ? -1 : 1;
      if (!room(side)) side = -side;
      if (room(side)) a.ot = { car: blocker, side, until: R.time + 7 };
    }
    if (a.ot) { dT = a.ot.car.d + a.ot.side * 2.7; vT *= 0.975; }
    if (dMin <= dMax) dT = clamp(dT, dMin, dMax); else dT = a.d;
    vT *= 1 - 0.035 * Math.min(1, Math.abs(a.d - lineD) / 2.5);
    if (a.cool) vT *= 0.55; // tour d'honneur
  }

  // --- latéral
  const lr = latRate * Math.min(1, a.v / 15 + 0.1);
  const d0 = a.d;
  a.d += clamp(dT - a.d, -lr * dt, lr * dt);

  // --- longitudinal
  const v = a.v, v2 = v * v;
  const air = T.air || 1;
  const cd = KD * air * (a.drs ? CAR.cdADrs / CAR.cdA : 1) * (1 - 0.3 * a.tow);
  const cap = a.mu * Math.max(0.3 * G, G + v2 * T.kv[i] + KL * air * v2 / m);
  const acc = Math.min(a.pf * CAR.power / (m * Math.max(v, 8)), cap * 0.6) - cd * v2 / m - CAR.roll * G - G * T.slope[i];
  const brk = cap * 0.95 + cd * v2 / m + G * T.slope[i];
  const tgt = Math.min(vT, vCap);
  a.braking = v > tgt + 0.3;
  a.v = Math.max(0, v < tgt ? Math.min(v + acc * dt, tgt) : Math.max(v - brk * 1.15 * dt, tgt));
  a.acc = (a.v - v) / dt;

  // --- avance le long du circuit
  const step = a.v * dt;
  a.s = T.wrap(a.s + step / Math.max(0.5, 1 - a.d * T.k[i]));
  a.run += step;
  const p = T.posAt(a.s, a.d);
  a.x = p.x; a.z = p.z;
  const want = p.psi + Math.atan2((a.d - d0) / dt, Math.max(a.v, 6));
  let dp = want - a.psi;
  while (dp > Math.PI) dp -= 2 * Math.PI;
  while (dp < -Math.PI) dp += 2 * Math.PI;
  a.psi += dp * Math.min(1, dt * 12);
  a.steer = clamp(CAR.L * line.k[i], -0.3, 0.3);
  a.wear = Math.min(1, a.wear + WEAR_BASE * COMPOUNDS[a.compound].usure * step * 1.05);
  a.fuel = Math.max(0, a.fuel - step * 1.5 / T.length);
}
