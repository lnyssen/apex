// Fabrique la boucle moteur à partir d'un enregistrement (WAV mono 16 bits) :
// suivi de la hauteur, hauteur ramenée à une valeur fixe (Doppler et montée en régime retirés),
// volume régulier, fondu enchaîné de bouclage, sortie WAV mono 22 050 Hz.
// node tools/make-loop.mjs entree.wav sortie.wav debut fin hauteurCible [hauteurDepart]
import fs from 'fs';
const [inp, outp, t0s, t1s, f0s, fstart] = process.argv.slice(2);
const t0 = +t0s, t1 = +t1s, F0 = +f0s;
const b = fs.readFileSync(inp); let off = 12, sr = 44100, dOff = 0, dLen = 0;
while (off < b.length) { const id = b.toString('ascii', off, off + 4), len = b.readUInt32LE(off + 4); if (id === 'fmt ') sr = b.readUInt32LE(off + 12); if (id === 'data') { dOff = off + 8; dLen = len; break; } off += 8 + len; }
const n = dLen / 2, d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = b.readInt16LE(dOff + i * 2) / 32768;

// hauteur toutes les 10 ms, contrainte autour de l'estimation précédente
const W = 2048, pts = []; let prev = +(fstart || F0);
for (let t = t0 - 0.2; t < t1 + 0.2; t += 0.01) {
  const s = Math.round(t * sr); let best = -1e9, bl = 0;
  const lo = Math.round(sr / (prev * 1.08)), hi = Math.round(sr / (prev / 1.08));
  for (let l = lo; l <= hi; l++) { let a = 0; for (let i = 0; i < W; i += 2) a += d[s + i] * d[s + i + l]; if (a > best) { best = a; bl = l; } }
  prev = sr / bl; pts.push([t + W / 2 / sr, prev]);
}
const P = pts.map((p, i) => { let s = 0, k = 0; for (let j = -8; j <= 8; j++) if (pts[i + j]) { s += pts[i + j][1]; k++; } return [p[0], s / k]; });
const fAt = t => { for (let i = 1; i < P.length; i++) if (P[i][0] >= t) { const a = P[i - 1], c = P[i], u = (t - a[0]) / (c[0] - a[0]); return a[1] + (c[1] - a[1]) * u; } return P[P.length - 1][1]; };

// lecture à vitesse variable
const out = []; let pos = t0 * sr;
while (pos < t1 * sr) { const i = Math.floor(pos), u = pos - i; out.push(d[i] * (1 - u) + d[i + 1] * u); pos += F0 / fAt(pos / sr); }
// volume régulier
const N = out.length, E = Math.round(0.15 * sr), env = new Float32Array(N); let acc = 0;
for (let i = 0; i < N; i++) { acc += out[i] ** 2; if (i >= E) acc -= out[i - E] ** 2; env[i] = Math.sqrt(acc / Math.min(i + 1, E)); }
const g = out.map((x, i) => x / Math.max(1e-4, env[Math.min(N - 1, i + (E >> 1))]));
// bouclage : fondu de 350 ms
const X = Math.round(0.35 * sr), L = N - X, loop = new Float32Array(L);
for (let i = 0; i < L; i++) loop[i] = g[i];
for (let i = 0; i < X; i++) { const w = i / X; loop[i] = g[i] * Math.sqrt(w) + g[L + i] * Math.sqrt(1 - w); }
// 22 050 Hz (petit filtre avant décimation)
const M = Math.floor(L / 2), ds = new Float32Array(M);
for (let k = 0; k < M; k++) { const i = 2 * k; ds[k] = (loop[(i - 1 + L) % L] + 2 * loop[i] + loop[(i + 1) % L]) / 4; }
let pk = 0; for (const x of ds) pk = Math.max(pk, Math.abs(x));
const o = Buffer.alloc(44 + M * 2);
o.write('RIFF', 0); o.writeUInt32LE(36 + M * 2, 4); o.write('WAVEfmt ', 8); o.writeUInt32LE(16, 16); o.writeUInt16LE(1, 20); o.writeUInt16LE(1, 22);
o.writeUInt32LE(22050, 24); o.writeUInt32LE(44100, 28); o.writeUInt16LE(2, 32); o.writeUInt16LE(16, 34); o.write('data', 36); o.writeUInt32LE(M * 2, 40);
for (let i = 0; i < M; i++) o.writeInt16LE(Math.round(ds[i] / pk * 0.89 * 32767), 44 + i * 2);
fs.writeFileSync(outp, o);
console.log(`boucle ${(M / 22050).toFixed(2)} s, hauteur source ${Math.round(P[20][1])} → ${Math.round(P[P.length - 20][1])} Hz, ramenée à ${F0} Hz`);
