// Circuit : tracé réel lissé et échantillonné tous les ~2 m, avec altitude.
// Maths pures (pas de Three.js) pour pouvoir tourner aussi dans tools/check.mjs.
//
// Repère : plan (x, z), altitude y. Tangente t = (cos ψ, sin ψ), normale n = (-sin ψ, cos ψ)
// qui pointe vers la DROITE du sens de marche. Donc d > 0 = à droite de l'axe, courbure > 0 = virage à droite.
// La voie des stands longe la ligne droite de départ du côté T.ps (+1 à droite, -1 à gauche) ;
// les décalages de T.pit (laneD, boxD…) se lisent donc toujours « vers les stands ».

import { CIRCUITS } from './circuits.js';

export { CIRCUITS };
export const HW = 7;      // demi-largeur de piste par défaut (def.hw pour les circuits plus étroits)
export const KERB = 1.6;  // largeur des vibreurs
export const SURF = { ROAD: 0, KERB: 1, GRASS: 2, GRAVEL: 3, PIT: 4 };

const smooth01 = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Lissage gaussien périodique d'un tableau
function gauss(a, sigma) {
  const n = a.length, r = Math.ceil(sigma * 3), w = [];
  let sum = 0;
  for (let k = -r; k <= r; k++) { const v = Math.exp(-k * k / (2 * sigma * sigma)); w.push(v); sum += v; }
  const o = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let k = -r; k <= r; k++) v += a[(i + k + n) % n] * w[k + r];
    o[i] = v / sum;
  }
  return o;
}

// Polyligne fermée → points régulièrement espacés d'environ `step` mètres, en partant du premier point
function resample(px, pz, step, count) {
  const N = px.length, cum = [0];
  for (let k = 1; k <= N; k++) cum.push(cum[k - 1] + Math.hypot(px[k % N] - px[k - 1], pz[k % N] - pz[k - 1]));
  const L = cum[N], n = count || Math.round(L / step);
  const x = new Float64Array(n), z = new Float64Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = i * L / n;
    while (cum[k + 1] < t) k++;
    const f = (t - cum[k]) / (cum[k + 1] - cum[k] || 1);
    x[i] = px[k] + (px[(k + 1) % N] - px[k]) * f;
    z[i] = pz[k] + (pz[(k + 1) % N] - pz[k]) * f;
  }
  return { x, z, L };
}

export function buildTrack(def = CIRCUITS[0]) {
  const HW = def.hw || 7;
  // 1) tracé : polyligne réelle, densifiée au mètre puis lissée (les lignes droites restent droites)
  const raw = def.pts, N = raw.length / 2;
  const rx = [], rz = [];
  for (let k = 0; k < N; k++) { rx.push(raw[2 * k]); rz.push(raw[2 * k + 1]); }
  const d1 = resample(rx, rz, 1);
  const sx = gauss(gauss(d1.x, 6), 6), sz = gauss(gauss(d1.z, 6), 6);
  const d2 = resample(sx, sz, 1);
  let n = Math.round(d2.L / 2);
  n -= n % 4;
  const fin = resample(d2.x, d2.z, 0, n);
  const x = fin.x, z = fin.z, length = fin.L, ds = length / n;

  // 2) tangentes, normales, courbure
  const tx = new Float64Array(n), tz = new Float64Array(n);
  const nx = new Float64Array(n), nz = new Float64Array(n);
  const psi = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i - 1 + n) % n, q = (i + 1) % n;
    const dx = x[q] - x[p], dz = z[q] - z[p], l = Math.hypot(dx, dz);
    tx[i] = dx / l; tz[i] = dz / l;
    nx[i] = -tz[i]; nz[i] = tx[i];
    psi[i] = Math.atan2(tz[i], tx[i]);
  }
  let kk = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i - 1 + n) % n, q = (i + 1) % n;
    let dp = psi[q] - psi[p];
    while (dp > Math.PI) dp -= 2 * Math.PI;
    while (dp < -Math.PI) dp += 2 * Math.PI;
    kk[i] = dp / (2 * ds);
  }
  kk = gauss(kk, 1.5);

  // 3) altitude : points clés interpolés en douceur (Hermite périodique), puis lissés
  const E = def.elev || [[0, 0]];
  const h0 = new Float64Array(n);
  const at = k => { const m = E.length, w = Math.floor(k / m); const e = E[((k % m) + m) % m]; return [e[0] + w, e[1]]; };
  for (let i = 0; i < n && E.length > 1; i++) {
    const f = i / n;
    let a = 0;
    for (let k = 0; k < E.length; k++) if (E[k][0] <= f) a = k;
    const p0 = at(a - 1), p1 = at(a), p2 = at(a + 1), p3 = at(a + 2);
    const u = (f - p1[0]) / (p2[0] - p1[0]);
    const m1 = (p2[1] - p0[1]) / (p2[0] - p0[0]) * (p2[0] - p1[0]);
    const m2 = (p3[1] - p1[1]) / (p3[0] - p1[0]) * (p2[0] - p1[0]);
    const u2 = u * u, u3 = u2 * u;
    h0[i] = (2 * u3 - 3 * u2 + 1) * p1[1] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2[1] + (u3 - u2) * m2;
  }
  const hs = gauss(h0, 12);
  const slope = new Float64Array(n), kv0 = new Float64Array(n);
  for (let i = 0; i < n; i++) slope[i] = (hs[(i + 1) % n] - hs[(i - 1 + n) % n]) / (2 * ds);
  for (let i = 0; i < n; i++) kv0[i] = (slope[(i + 1) % n] - slope[(i - 1 + n) % n]) / (2 * ds);

  const T = { def, n, ds, length, x, z, tx, tz, nx, nz, psi, k: kk, h: hs, slope, kv: gauss(kv0, 3), hw: HW, air: def.air || 1 };

  T.idx = s => ((Math.round(s / ds) % n) + n) % n;
  T.rel = s => (s > length / 2 ? s - length : s);           // position signée par rapport à la ligne
  T.wrap = s => ((s % length) + length) % length;
  T.delta = (a, b) => {                                      // b - a, ramené dans ]-L/2, L/2]
    let d = b - a;
    if (d > length / 2) d -= length; else if (d <= -length / 2) d += length;
    return d;
  };

  // 4) place disponible de chaque côté avant de rencontrer une autre portion du circuit
  const roomL = new Float64Array(n).fill(400), roomR = new Float64Array(n).fill(400);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j += 2) {
      const vx = x[j] - x[i], vz = z[j] - z[i];
      if (Math.abs(vx) > 400 || Math.abs(vz) > 400) continue;
      if (Math.abs(T.delta(i * ds, j * ds)) < 40) continue;
      const along = vx * tx[i] + vz * tz[i];
      if (Math.abs(along) > 25) continue;
      const lat = vx * nx[i] + vz * nz[i];
      if (lat > 0) roomR[i] = Math.min(roomR[i], lat); else roomL[i] = Math.min(roomL[i], -lat);
    }
  }
  T.roomL = roomL; T.roomR = roomR;

  // 5) voie des stands le long de la ligne droite de départ
  let a0 = 0, b0 = 0;
  while (a0 > -n / 3 && Math.abs(kk[(a0 - 1 + n) % n]) < 0.0035) a0--;
  while (b0 < n / 3 && Math.abs(kk[(b0 + 1) % n]) < 0.0035) b0++;
  // la voie des stands tient dans la ligne droite de départ, du côté où aucune autre portion
  // du circuit ne passe à proximité (plus long tronçon dégagé, droite de préférence)
  const lo = Math.max(a0 * ds - 20, -340), hi = Math.min(b0 * ds + 10, 320);
  const longest = (room, need) => {
    let best = [0, 0], start = null;
    for (let s = lo; s <= hi + ds; s += ds) {
      const ok = s <= hi && room[T.idx(s)] >= need;
      if (ok && start === null) start = s;
      if (!ok && start !== null) { if (s - start > best[1] - best[0]) best = [start, s - ds]; start = null; }
    }
    return best;
  };
  let side = 1, span = [lo, hi];
  if (!def.stands) {
    for (const need of [60, 45, 30, 0]) {
      const r = longest(roomR, need), l = longest(roomL, need);
      const lr = r[1] - r[0], ll = l[1] - l[0];
      if (Math.max(lr, ll) >= 300 || need === 0) { if (lr >= ll - 40) { side = 1; span = r; } else { side = -1; span = l; } break; }
    }
  } else side = def.stands;
  let in0 = span[0], out1 = Math.min(span[1], in0 + 590);
  if (out1 - in0 < 330) in0 = out1 - 330;
  const pit = { in0, in1: in0 + 55, wall0: in0 + 60, out0: out1 - 65, wall1: out1 - 70, out1, wallD: HW + 1.5, laneD: HW + 5, boxD: HW + 10, outer: HW + 13.5, limit: 80 / 3.6 };
  pit.sp = Math.min(17, (pit.wall1 - pit.wall0 - 40) / 10);
  pit.box0 = pit.wall0 + 20 + pit.sp / 2;
  T.pit = pit;
  T.ps = side;
  let room = Infinity;
  for (let s = in0; s <= out1; s += ds) room = Math.min(room, (side > 0 ? roomR : roomL)[T.idx(s)]);
  T.pitRoom = room;  // place pour le bâtiment des stands
  T.pitW = r => smooth01(pit.in0, pit.in1, r) * (1 - smooth01(pit.out0, pit.out1, r));

  // 6) dégagements : plus larges à l'extérieur des virages, bornés par la place disponible
  const spread = (raw, back, fwd) => {
    const m = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let j = -back; j <= fwd; j++) v = Math.max(v, raw[(i + j + n) % n]);
      m[i] = v;
    }
    return gauss(m, 8);
  };
  const rawL = new Float64Array(n), rawR = new Float64Array(n), rawK = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rawL[i] = kk[i] > 0 ? Math.min(1, kk[i] / 0.012) : 0;   // virage à droite → extérieur à gauche
    rawR[i] = kk[i] < 0 ? Math.min(1, -kk[i] / 0.012) : 0;
    rawK[i] = Math.abs(kk[i]) > 0.0055 ? 1 : 0;
  }
  const offL = spread(rawL, 45, 35), offR = spread(rawR, 45, 35);
  const walls = !!def.murs;
  T.left = new Float64Array(n); T.right = new Float64Array(n);
  T.gravL = new Uint8Array(n); T.gravR = new Uint8Array(n);
  T.kerb = new Uint8Array(n);
  T.pitOuter = new Float64Array(n);   // bord extérieur de l'asphalte des stands (0 hors de la zone)
  let L = new Float64Array(n), R = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = walls ? HW + 2.6 + 3 * offL[i] : HW + 8 + 17 * offL[i];
    R[i] = walls ? HW + 2.6 + 3 * offR[i] : HW + 8 + 17 * offR[i];
    L[i] = Math.max(HW + 1.8, Math.min(L[i], roomL[i] / 2 - 1));
    R[i] = Math.max(HW + 1.8, Math.min(R[i], roomR[i] / 2 - 1));
  }
  L = gauss(L, 3); R = gauss(R, 3);
  for (let i = 0; i < n; i++) {
    const w = T.pitW(T.rel(i * ds));
    if (T.ps > 0) R[i] += (pit.outer - R[i]) * w; else L[i] += (pit.outer - L[i]) * w;
    T.left[i] = L[i]; T.right[i] = R[i];
    T.pitOuter[i] = w > 0 ? HW + (pit.outer - HW) * w : 0;
    T.gravL[i] = !walls && offL[i] > 0.3 && L[i] > HW + 6 && !(T.ps < 0 && w > 0) ? 1 : 0;
    T.gravR[i] = !walls && offR[i] > 0.3 && R[i] > HW + 6 && !(T.ps > 0 && w > 0) ? 1 : 0;
    let kb = 0;
    for (let j = -7; j <= 7; j++) kb = Math.max(kb, rawK[(i + j + n) % n]);
    T.kerb[i] = kb;
  }

  // 7) lignes droites et zones DRS (les deux plus longues)
  const runs = [];
  let i0 = 0;
  while (i0 < n && Math.abs(kk[i0]) < 0.002) i0++;
  for (let c = 0, i = i0; c < n;) {
    if (Math.abs(kk[i % n]) < 0.002) {
      let len = 0;
      const a = i;
      while (len < n && Math.abs(kk[i % n]) < 0.002) { i++; len++; c++; }
      if (len * ds > 250) runs.push({ a: a % n, len });
    } else { i++; c++; }
  }
  runs.sort((p, q) => q.len - p.len);
  T.drs = runs.slice(0, 2).map(r => {
    const sA = r.a * ds, sB = (r.a + r.len) * ds;
    return { detect: T.wrap(sA - 70), start: T.wrap(sA + 30), end: T.wrap(sB) };
  });
  T.inZone = (s, zn) => (zn.start <= zn.end ? s >= zn.start && s <= zn.end : s >= zn.start || s <= zn.end);

  // 8) stands et grille
  T.boxS = team => pit.box0 + team * pit.sp;               // abscisse relative du box d'une écurie
  T.gridSlot = k => ({ s: T.wrap(-8 - 8 * k), d: k % 2 === 0 ? -3 : 3 });

  // Altitude en s (interpolée)
  T.hAt = s => {
    const u = T.wrap(s) / ds, i = Math.floor(u) % n, f = u - Math.floor(u);
    return hs[i] + (hs[(i + 1) % n] - hs[i]) * f;
  };

  // Position monde pour (s, d)
  T.posAt = (s, d) => {
    const u = T.wrap(s) / ds;
    const i = Math.floor(u) % n, j = (i + 1) % n, f = u - Math.floor(u);
    const ax = tx[i] + (tx[j] - tx[i]) * f, az = tz[i] + (tz[j] - tz[i]) * f;
    const l = Math.hypot(ax, az);
    return {
      x: x[i] + (x[j] - x[i]) * f - (az / l) * d,
      z: z[i] + (z[j] - z[i]) * f + (ax / l) * d,
      y: hs[i] + (hs[j] - hs[i]) * f,
      psi: Math.atan2(az, ax),
    };
  };

  // Projection d'un point monde sur le circuit. hint < 0 → recherche complète.
  T.locate = (px, pz, hint) => {
    let best = 0, bdist = Infinity;
    if (hint < 0) {
      for (let i = 0; i < n; i++) {
        const e = (px - x[i]) ** 2 + (pz - z[i]) ** 2;
        if (e < bdist) { bdist = e; best = i; }
      }
    } else {
      for (let j = -40; j <= 40; j++) {
        const i = (hint + j + n) % n;
        const e = (px - x[i]) ** 2 + (pz - z[i]) ** 2;
        if (e < bdist) { bdist = e; best = i; }
      }
    }
    const dx = px - x[best], dz = pz - z[best];
    const along = dx * tx[best] + dz * tz[best];
    return { i: best, s: T.wrap(best * ds + along), d: dx * nx[best] + dz * nz[best] };
  };

  // Type de revêtement sous le point (i, d)
  T.surface = (i, d) => {
    const ad = Math.abs(d);
    if (ad <= HW) return SURF.ROAD;
    if (d * T.ps > 0 && ad <= T.pitOuter[i]) return SURF.PIT;
    if (ad <= HW + KERB && T.kerb[i]) return SURF.KERB;
    if (ad > HW + 3 && (d < 0 ? T.gravL[i] : T.gravR[i])) return SURF.GRAVEL;
    return SURF.GRASS;
  };

  return T;
}
