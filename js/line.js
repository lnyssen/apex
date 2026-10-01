// Trajectoire idéale (courbure minimale) et profil de vitesse. Maths pures.

import { CAR, G, RHO, AERO_EFF } from './config.js';

export function buildLine(T) {
  const n = T.n, step = 4, M = n / step, lim = T.hw - 1.25;
  const cx = new Float64Array(M), cz = new Float64Array(M), nx = new Float64Array(M), nz = new Float64Array(M);
  const px = new Float64Array(M), pz = new Float64Array(M), o = new Float64Array(M);
  for (let j = 0; j < M; j++) {
    const i = j * step;
    cx[j] = px[j] = T.x[i]; cz[j] = pz[j] = T.z[i];
    nx[j] = T.nx[i]; nz[j] = T.nz[i];
  }
  // Relaxation de Gauss-Seidel sur l'énergie de flexion : chaque point glisse le long
  // de sa normale vers la position qui minimise la courbure locale.
  const w = 1.6;
  for (let it = 0; it < 9000; it++) {
    for (let j = 0; j < M; j++) {
      const a = (j - 2 + M) % M, b = (j - 1 + M) % M, c = (j + 1) % M, d = (j + 2) % M;
      const gx = (4 * (px[b] + px[c]) - px[a] - px[d]) / 6;
      const gz = (4 * (pz[b] + pz[c]) - pz[a] - pz[d]) / 6;
      let t = (gx - cx[j]) * nx[j] + (gz - cz[j]) * nz[j];
      t = o[j] + (t - o[j]) * w;
      t = Math.max(-lim, Math.min(lim, t));
      o[j] = t;
      px[j] = cx[j] + nx[j] * t;
      pz[j] = cz[j] + nz[j] * t;
    }
  }
  // Remontée à la résolution du circuit (Catmull-Rom scalaire, périodique)
  const off = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = Math.floor(i / step), u = (i % step) / step;
    const p0 = o[(j - 1 + M) % M], p1 = o[j], p2 = o[(j + 1) % M], p3 = o[(j + 2) % M];
    off[i] = 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u);
  }
  const lx = new Float64Array(n), lz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    lx[i] = T.x[i] + T.nx[i] * off[i];
    lz[i] = T.z[i] + T.nz[i] * off[i];
  }
  // Courbure et pas de la trajectoire
  const psi = new Float64Array(n), dl = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i - 1 + n) % n, q = (i + 1) % n;
    psi[i] = Math.atan2(lz[q] - lz[p], lx[q] - lx[p]);
    dl[i] = Math.hypot(lx[q] - lx[i], lz[q] - lz[i]);
  }
  let k = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i - 1 + n) % n, q = (i + 1) % n;
    let dp = psi[q] - psi[p];
    while (dp > Math.PI) dp -= 2 * Math.PI;
    while (dp < -Math.PI) dp += 2 * Math.PI;
    k[i] = dp / (dl[p] + dl[i]);
  }
  for (let pass = 0; pass < 4; pass++) {
    const s = new Float64Array(n);
    for (let i = 0; i < n; i++) s[i] = (k[(i - 1 + n) % n] + 2 * k[i] + k[(i + 1) % n]) / 4;
    k = s;
  }
  return { off, x: lx, z: lz, k, dl, psi };
}

// Profil de vitesse limite le long de la trajectoire pour une adhérence et une puissance données.
// Renvoie vlim (limite en virage + freinages), vfwd (avec accélérations) et le temps au tour.
export function computeProfile(T, line, p) {
  const n = T.n, mu = p.mu, m = p.mass, pf = p.pf ?? 1, air = T.air || 1;
  const kd = 0.5 * RHO * air * CAR.cdA, kl = 0.5 * RHO * air * CAR.clA * AERO_EFF;
  const VTOP = 105;
  const v = new Float32Array(n);
  // adhérence disponible (en m/s²) : pesanteur, compression verticale, appui
  const capAt = (j, vv) => mu * Math.max(0.3 * G, G + vv * vv * T.kv[j] + kl * vv * vv / m);
  for (let i = 0; i < n; i++) {
    const c = Math.abs(line.k[i]);
    // plus grande vitesse telle que v²·c ≤ adhérence
    let lo = 0, hi = VTOP;
    for (let it = 0; it < 22; it++) { const mid = (lo + hi) / 2; if (mid * mid * c <= capAt(i, mid)) lo = mid; else hi = mid; }
    v[i] = Math.min(VTOP, lo * 0.985);
  }
  for (let c = 2 * n - 1; c >= 0; c--) {
    const j = c % n, q = (j + 1) % n, vn = v[q];
    const cap = capAt(j, vn);
    const lat = vn * vn * Math.abs(line.k[j]);
    let ab = Math.sqrt(Math.max(0, cap * cap - lat * lat)) * 0.93;
    ab = Math.min(ab, CAR.brakeMax / m) + kd * vn * vn / m + G * T.slope[j];
    v[j] = Math.min(v[j], Math.sqrt(vn * vn + 2 * Math.max(1, ab) * line.dl[j]));
  }
  const u = new Float32Array(v);
  for (let c = 0; c < 2 * n; c++) {
    const j = c % n, q = (j + 1) % n, vj = Math.max(u[j], 1);
    const cap = capAt(j, vj);
    const lat = vj * vj * Math.abs(line.k[j]);
    const trac = Math.sqrt(Math.max(0, cap * cap * 0.36 - lat * lat * 0.36));
    const a = Math.min(pf * CAR.power / (m * vj), trac) - kd * vj * vj / m - G * T.slope[j];
    u[q] = Math.min(v[q], Math.sqrt(Math.max(1, vj * vj + 2 * a * line.dl[j])));
  }
  let lap = 0;
  for (let i = 0; i < n; i++) lap += line.dl[i] / Math.max(1, (u[i] + u[(i + 1) % n]) / 2);
  return { vlim: v, vfwd: u, lap };
}
