// Pilote automatique pour la voiture du joueur : poursuite de la trajectoire idéale.
// Sert aux vérifications (tools/check.mjs) et au mode démonstration (apex.demo dans la console).

import { CAR, COMPOUNDS } from './config.js';
import { steerLimit, lateralCap } from './physics.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Part du freinage encore possible sans faire tirer tout droit la voiture en virage
export function brakeRoom(c) {
  const u = Math.min(1, Math.abs(c.ayf) / lateralCap(c.speed, COMPOUNDS[c.compound].mu, CAR.mass + c.fuel));
  return Math.max(0.2, Math.sqrt(1 - u * u));
}

// prof : profil de vitesse limite ; factor : part du rythme idéal ; digital : commandes tout ou rien
// Braquage (-1..1) qui suit la trajectoire idéale : poursuite pure depuis l'essieu arrière
export function lineSteer(R) {
  const T = R.T, line = R.line, P = R.player, c = P.phys;
  const v = c.speed, Ld = 6 + 0.17 * v;
  const i = T.idx(P.s + Ld - CAR.b);
  const rx = c.x - Math.cos(c.psi) * CAR.b, rz = c.z - Math.sin(c.psi) * CAR.b;
  const dx = line.x[i] - rx, dz = line.z[i] - rz;
  let ang = Math.atan2(dz, dx) - c.psi;
  while (ang > Math.PI) ang -= 2 * Math.PI;
  while (ang < -Math.PI) ang += 2 * Math.PI;
  const delta = Math.atan(2 * CAR.L * Math.sin(ang) / Math.hypot(dx, dz));
  return clamp(delta / steerLimit(v, COMPOUNDS[c.compound].mu, CAR.mass + c.fuel), -1, 1);
}

// Aide à la direction du joueur : suit la forme du circuit en gardant la voie où se trouve la voiture
// (avec seulement une légère attirance vers la trajectoire idéale). Le pilote choisit sa position,
// l'aide ne le tire plus d'un côté à l'autre de la piste.
export function laneSteer(R, pull = 0.2) {
  const T = R.T, P = R.player, c = P.phys;
  const v = c.speed, Ld = 6 + 0.17 * v, s = P.s + Ld - CAR.b, i = T.idx(s);
  const edge = T.hw - 1.2;
  const d = clamp(P.d + (R.line.off[i] - P.d) * pull, -edge, edge);
  const p = T.posAt(s, d);
  const rx = c.x - Math.cos(c.psi) * CAR.b, rz = c.z - Math.sin(c.psi) * CAR.b;
  const dx = p.x - rx, dz = p.z - rz;
  let ang = Math.atan2(dz, dx) - c.psi;
  while (ang > Math.PI) ang -= 2 * Math.PI;
  while (ang < -Math.PI) ang += 2 * Math.PI;
  const delta = Math.atan(2 * CAR.L * Math.sin(ang) / Math.hypot(dx, dz));
  return clamp(delta / steerLimit(v, COMPOUNDS[c.compound].mu, CAR.mass + c.fuel), -1, 1);
}

// Vitesse visée : profil un peu plus loin devant, réduite si la voiture s'écarte de la trajectoire
export function targetSpeed(R, prof, factor) {
  const T = R.T, P = R.player, v = P.phys.speed;
  const err = Math.abs(P.d - R.line.off[P.loc.i]);
  return prof[T.idx(P.s + 2 + v * 0.06)] * factor * (1 - 0.05 * clamp(err - 1.2, 0, 4));
}

export function autopilot(R, prof, factor, digital = false) {
  const T = R.T, P = R.player, c = P.phys, v = c.speed;
  const x = lineSteer(R);
  const vT = targetSpeed(R, prof, factor);
  if (digital) {
    return { steer: Math.abs(x) > 0.3 ? Math.sign(x) : 0, throttle: v < vT - 1 ? 1 : 0, brake: v > vT + 1 ? 1 : 0, analog: false };
  }
  return {
    steer: x,
    throttle: v < vT ? clamp((vT - v) * 0.6, 0, 1) : 0,
    brake: v > vT + 0.2 ? clamp((v - vT) * 0.8, 0, brakeRoom(c)) : 0,
    analog: true,
  };
}
