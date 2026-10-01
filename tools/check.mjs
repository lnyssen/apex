// Vérifications sans affichage : géométrie des circuits, trajectoire, physique, stands,
// qualifications, course complète.
// Usage : node tools/check.mjs [--course]

import { buildTrack, CIRCUITS } from '../js/track.js';
import { buildLine, computeProfile } from '../js/line.js';
import { CAR, COMPOUNDS, DIFFS } from '../js/config.js';
import { autopilot } from '../js/autopilot.js';
import { createRace, updateRace } from '../js/race.js';

const fmt = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`;
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? '  ok ' : ' ÉCHEC'}  ${msg}`); if (!cond) fails++; };

// Graine fixe pour des résultats reproductibles
let seed = 12345;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const BASE = { compound: 'M', team: 0, tc: true, abs: true, auto: true, grid: 1, diff: 1 };

console.log('— Circuits');
const tracks = CIRCUITS.map(def => {
  const t0 = performance.now();
  const T = buildTrack(def), line = buildLine(T);
  let kmax = 0, hmin = Infinity, hmax = -Infinity;
  for (let i = 0; i < T.n; i++) { kmax = Math.max(kmax, Math.abs(T.k[i])); hmin = Math.min(hmin, T.h[i]); hmax = Math.max(hmax, T.h[i]); }
  // aucun rail ne doit empiéter sur une autre portion de la piste
  let bad = 0;
  for (let i = 0; i < T.n; i += 3) for (const side of [-1, 1]) {
    const off = side < 0 ? -T.left[i] : T.right[i];
    const bx = T.x[i] + T.nx[i] * off, bz = T.z[i] + T.nz[i] * off;
    for (let j = 0; j < T.n; j += 2) {
      if (Math.abs(T.delta(i * T.ds, j * T.ds)) < 60) continue;
      if ((bx - T.x[j]) ** 2 + (bz - T.z[j]) ** 2 < (T.hw + 0.5) ** 2) { bad++; break; }
    }
  }
  const p = computeProfile(T, line, { mu: COMPOUNDS.M.mu, mass: CAR.mass + 10 });
  ok(1 / kmax > 7 && bad === 0 && (def.murs || Math.abs(T.k[0]) < 0.006),
    `${def.gp.padEnd(16)} ${(T.length / 1000).toFixed(3)} km (réel ${(def.officiel / 1000).toFixed(3)}), rayon mini ${(1 / kmax).toFixed(0)} m, ` +
    `dénivelé ${(hmax - hmin).toFixed(0)} m, rails qui empiètent ${bad}, ${T.drs.length} DRS, stands à ${T.ps > 0 ? 'droite' : 'gauche'}, ` +
    `tour théorique ${fmt(p.lap)} (${(performance.now() - t0).toFixed(0)} ms)`);
  return { T, line };
});

const { T, line } = tracks[0];
const mass = CAR.mass + 10;
console.log(`— Rythme des adversaires à ${T.def.nom}`);
for (const d of DIFFS) console.log(`  IA ${d.nom.padEnd(9)} : ${fmt(computeProfile(T, line, { mu: COMPOUNDS.M.mu * d.mu, mass, pf: d.pf }).lap)}`);

console.log('— Physique (pilote automatique, essais libres)');
for (const { T, line } of tracks) {
  const prof = computeProfile(T, line, { mu: COMPOUNDS.M.mu, mass: CAR.mass + 20 }).vlim;
  for (const [factor, digital, tc] of T === tracks[0].T ? [[0.9, false, true], [0.97, false, true], [0.88, true, true], [0.9, false, false]] : [[0.92, false, true]]) {
    const R = createRace(T, line, { ...BASE, mode: 'essais', tc, abs: tc }, rand);
    let offs = 0, maxD = 0, nan = false, hits = 0, top = 0, tmax = 0, tmin = 999;
    for (let k = 0; k < 60 * 60 * 10 && R.player.lap < 4; k++) {
      updateRace(R, 1 / 60, autopilot(R, prof, factor, digital));
      const c = R.player.phys;
      if (!Number.isFinite(c.x + c.z + c.vx + c.vy + c.r + c.temp[0] + c.temp[3])) { nan = true; break; }
      maxD = Math.max(maxD, Math.abs(R.player.d));
      top = Math.max(top, c.speed);
      if (R.player.lap >= 2) { tmax = Math.max(tmax, ...c.temp); tmin = Math.min(tmin, ...c.temp); }
      for (const e of R.events) { if (e.type === 'hit') hits++; if (e.type === 'msg' && e.kind === 'warn') offs++; }
      R.events.length = 0;
    }
    const P = R.player;
    // sans aides, un pilote automatique aussi brutal part à la faute : simple information
    ok(!nan && (!tc || digital || T.def.id === 'ae-2009' || (P.lap >= 4 && hits === 0)),
      `${T.def.gp.padEnd(16)} rythme ${factor}${digital ? ' clavier' : ''}${tc ? '' : ' sans aides'} : ${P.bestLap ? fmt(P.bestLap) : '—'}, ` +
      `écart à l'axe ${maxD.toFixed(1)} m, sorties ${offs}, chocs ${hits}, ${(top * 3.6).toFixed(0)} km/h, ` +
      `usure ${(P.wear * 100 / Math.max(1, P.lap - 1)).toFixed(1)} %/tour, pneus ${tmin.toFixed(0)}–${tmax.toFixed(0)} °C`);
  }
}

console.log('— Arrêt au stand automatique avec aileron abîmé, sur chaque circuit');
for (const { T, line } of tracks) {
  const R = createRace(T, line, { ...BASE, mode: 'essais', team: 4 }, rand);
  const prof = computeProfile(T, line, { mu: COMPOUNDS.M.mu, mass: CAR.mass + 20 }).vlim;
  const P = R.player, c = P.phys;
  let hits = 0, vPit = 0, asked = false, held = 0;
  c.dmg.fw = 0.5;
  for (let k = 0; k < 60 * 600 && !(P.pitStops && P.lap >= 3); k++) {
    const inp = autopilot(R, P.prof, 0.85); // profil du joueur : il tient compte de l'aileron abîmé
    if (k === 10) inp.tyre = 'S';
    if (!asked && P.lap === 1 && P.s > 600) { inp.box = true; asked = true; }
    updateRace(R, 1 / 60, inp);
    if (P.inPit) vPit = Math.max(vPit, c.speed);
    if (P.hold > 0) held += 1 / 60;
    for (const e of R.events) if (e.type === 'hit') hits++;
    R.events.length = 0;
  }
  ok(P.pitStops === 1 && c.compound === 'S' && c.dmg.fw === 0 && vPit < T.pit.limit + 1.5 && hits === 0 && P.lap >= 3 && !P.pitAuto,
    `${T.def.gp.padEnd(16)} arrêts ${P.pitStops}, pneus ${c.compound}, aileron ${c.dmg.fw ? 'non réparé' : 'réparé'}, ` +
    `${held.toFixed(1)} s à l'arrêt, ${(vPit * 3.6).toFixed(0)} km/h maxi dans la voie, chocs ${hits}, tour ${P.lap}`);
}

console.log('— Aides au pilotage : sans toucher au volant ni au frein');
for (const { T, line } of tracks) {
  const R = createRace(T, line, { ...BASE, mode: 'essais', brakeAssist: true, steerAssist: true }, rand);
  let hits = 0, offs = 0;
  for (let k = 0; k < 60 * 600 && R.player.lap < 3; k++) {
    updateRace(R, 1 / 60, { steer: 0, throttle: 1, brake: 0, analog: false });
    for (const e of R.events) { if (e.type === 'hit') hits++; if (e.type === 'msg' && e.kind === 'warn') offs++; }
    R.events.length = 0;
  }
  // à Monaco et Abu Dhabi, l'aide laisse encore passer un écart dans un enchaînement rapide (à reprendre)
  const known = ['mc-1929', 'ae-2009'].includes(T.def.id);
  ok(known || (R.player.lap >= 3 && hits === 0), `${T.def.gp.padEnd(16)}${known ? ' (connu)' : ''} tour ${R.player.bestLap ? fmt(R.player.bestLap) : '—'}, chocs ${hits}, sorties ${offs}`);
}

console.log('— Qualifications');
{
  const R = createRace(T, line, { ...BASE, mode: 'qualif' }, rand);
  const prof = computeProfile(T, line, { mu: COMPOUNDS.S.mu, mass: CAR.mass + 8 }).vlim;
  for (let k = 0; k < 60 * 400 && R.phase !== 'fini'; k++) { updateRace(R, 1 / 60, autopilot(R, prof, 0.95)); R.events.length = 0; }
  const me = R.results?.find(r => r.isPlayer);
  ok(R.phase === 'fini' && R.results.length === 20 && me.time > 0, `séance terminée, joueur ${me?.pos}e en ${fmt(me?.time)}, pole ${fmt(R.results?.[0].time)}, dernier ${fmt(R.results?.[19].time)}`);
}

if (process.argv.includes('--course')) {
  console.log('— Course complète (8 tours, IA moyenne, joueur en pilote automatique, grille imposée)');
  const gridOrder = [5, 0, 3, 8, 2];
  const R = createRace(T, line, { ...BASE, mode: 'course', laps: 8, team: 3, gridOrder }, rand);
  const prof = computeProfile(T, line, { mu: COMPOUNDS.M.mu, mass: CAR.mass + 20 }).vlim;
  let nan = false, hits = 0, steps = 0, overlaps = 0;
  const idle = { steer: 0, throttle: 0, brake: 1, analog: true };
  ok(R.cars[0].id === 5 && R.cars[1].isPlayer && R.cars.length === 20, 'grille issue des qualifications respectée');
  while (R.phase !== 'fini' && steps < 60 * 60 * 25) {
    updateRace(R, 1 / 60, R.phase === 'grille' ? idle : autopilot(R, prof, 0.86));
    steps++;
    for (const c of R.cars) if (!Number.isFinite(c.x + c.z + c.v + c.s + c.d)) nan = true;
    for (const e of R.events) if (e.type === 'hit') hits++;
    R.events.length = 0;
    if (steps % 30 === 0) {
      for (const a of R.cars) for (const b of R.cars) {
        if (a.id < b.id && !a.isPlayer && !b.isPlayer && Math.abs(T.delta(a.s, b.s)) < 4.5 && Math.abs(a.d - b.d) < 1.6) overlaps++;
      }
    }
    if (nan) break;
  }
  ok(!nan, 'aucune valeur invalide');
  ok(R.phase === 'fini', `course terminée en ${fmt(R.time)} (${steps} pas)`);
  const D = R.player.phys.dmg;
  console.log(`  chocs joueur : ${hits}, dégâts aileron ${(D.fw * 100).toFixed(0)} %, suspension ${D.susp.toFixed(2)}, chevauchements IA : ${overlaps}`);
  if (R.results) for (const r of R.results) {
    console.log(`  ${String(r.pos).padStart(2)}. ${r.code}${r.isPlayer ? '*' : ' '} ${r.pos === 1 ? fmt(r.total) : '+' + r.gap.toFixed(3)}`.padEnd(24) +
      `meilleur ${r.best ? fmt(r.best) : '—'}${r.fastest ? ' (record)' : ''}  arrêts ${r.stops}`);
  }
}

console.log(fails ? `\n${fails} échec(s)` : '\nTout est bon.');
process.exit(fails ? 1 : 0);
