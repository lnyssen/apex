// Décor 3D : relief, piste, vibreurs, dégagements, rails, stands, tribunes, arbres ou immeubles, ciel.

import * as THREE from 'three';
import { KERB } from './track.js';
import { TEAMS } from './config.js';

// Générateur déterministe : le décor est identique à chaque chargement
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

function canvasTex(w, h, draw, aniso = 8) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

function speckle(g, w, h, base, n, amp, size = 2) {
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const light = rnd() > 0.5;
    g.fillStyle = `rgba(${light ? '255,255,255' : '0,0,0'},${(rnd() * amp).toFixed(3)})`;
    const s = 1 + rnd() * size;
    g.fillRect(rnd() * w, rnd() * h, s, s);
  }
}

// Bande de quadrilatères le long du circuit entre deux décalages latéraux dA(i) < dB(i),
// posée à l'altitude de la piste + y. test(i) choisit les échantillons ; color(i) colore un tronçon.
function strip(T, test, dA, dB, y, uScale, vScale, color) {
  const pos = [], uv = [], col = [];
  const n = T.n;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (!test(i) || !test(j)) continue;
    const a0 = dA(i), b0 = dB(i), a1 = dA(j), b1 = dB(j);
    const P = (k, d) => [T.x[k] + T.nx[k] * d, T.h[k] + y, T.z[k] + T.nz[k] * d];
    const A = P(i, a0), B = P(i, b0), C = P(j, a1), D = P(j, b1);
    pos.push(...A, ...B, ...C, ...B, ...D, ...C);
    const v0 = i * T.ds / vScale, v1 = (i + 1) * T.ds / vScale;
    uv.push(a0 / uScale, v0, b0 / uScale, v0, a1 / uScale, v1, b0 / uScale, v0, b1 / uScale, v1, a1 / uScale, v1);
    if (color) { const c = color(i); for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// Mur vertical le long du circuit au décalage d(i), de `below` sous la piste à `h` au-dessus
function wall(T, test, d, h, uScale, below = 0) {
  const pos = [], uv = [];
  const n = T.n;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (!test(i) || !test(j)) continue;
    const ax = T.x[i] + T.nx[i] * d(i), az = T.z[i] + T.nz[i] * d(i), ay = T.h[i];
    const bx = T.x[j] + T.nx[j] * d(j), bz = T.z[j] + T.nz[j] * d(j), by = T.h[j];
    pos.push(ax, ay - below, az, bx, by - below, bz, ax, ay + h, az, bx, by - below, bz, bx, by + h, bz, ax, ay + h, az);
    const u0 = i * T.ds / uScale, u1 = (i + 1) * T.ds / uScale, vb = -below / h;
    uv.push(u0, vb, u1, vb, u0, 1, u1, vb, u1, 1, u0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// Rendu partagé par tous les circuits. mobile : résolution et ombres allégées.
export function createRenderer(canvas, mobile) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = mobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  // éclairage d'ambiance pour les reflets : un ciel en dégradé au-dessus d'un sol sombre
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 p; void main(){ float h = normalize(p).y;
      vec3 sky = mix(vec3(0.85,0.9,1.0), vec3(0.25,0.5,0.95), clamp(h,0.0,1.0));
      vec3 gnd = mix(vec3(0.35,0.37,0.33), vec3(0.12,0.13,0.12), clamp(-h*3.0,0.0,1.0));
      vec3 c = h > 0.0 ? sky : gnd;
      c += vec3(3.0,2.7,2.3) * pow(max(0.0, dot(normalize(p), normalize(vec3(-0.45,0.72,-0.53)))), 64.0);
      gl_FragColor = vec4(c, 1.0); }`,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(envScene, 0.02).texture;
  pmrem.dispose();
  return { renderer, env, mobile };
}

export function createWorld(R0, T, line, prof) {
  const { env, mobile } = R0;
  const HW = T.hw, PIT = T.pit, ps = T.ps;
  seed = 7;
  for (const ch of T.def.id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const city = !!T.def.ville;
  const scene = new THREE.Scene();
  scene.environment = env;
  scene.environmentIntensity = 0.55;
  const HORIZON = city ? 0xd9e4ee : 0xcfe1f2;
  scene.fog = new THREE.Fog(HORIZON, 600, 3600);

  // --- lumière
  scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x5b6b45, 1.15));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  const sc = sun.shadow.camera;
  sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 10; sc.far = 400;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);
  const SUN_DIR = new THREE.Vector3(-0.45, 0.72, -0.53).normalize();

  // --- ciel
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(5000, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, fog: false, depthWrite: false,
      uniforms: { top: { value: new THREE.Color(0x2c6fd6) }, hor: { value: new THREE.Color(HORIZON) } },
      vertexShader: 'varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying float h; void main(){ gl_FragColor = vec4(mix(hor, top, pow(clamp(h,0.0,1.0),0.55)), 1.0); }',
    }));
  sky.renderOrder = -1;
  scene.add(sky);

  // --- textures peintes à la main sur canevas ; les reliefs fins passent par des cartes de normales
  // Carte de normales tirée d'une carte de hauteur (canevas en niveaux de gris)
  const normalFrom = (hc, strength) => {
    const w = hc.width, h = hc.height, src = hc.getContext('2d').getImageData(0, 0, w, h).data;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), out = g.createImageData(w, h);
    const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1), k = (y * w + x) * 4;
      out.data[k] = (-dx / l * 0.5 + 0.5) * 255; out.data[k + 1] = (dy / l * 0.5 + 0.5) * 255; out.data[k + 2] = (1 / l * 0.5 + 0.5) * 255; out.data[k + 3] = 255;
    }
    g.putImageData(out, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  };
  const canvas = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; };
  const blotches = (g, w, h, n, rMin, rMax, rgb, aMax) => {
    for (let k = 0; k < n; k++) {
      const x = rnd() * w, y = rnd() * h, r = rMin + rnd() * (rMax - rMin);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${rgb},${(rnd() * aMax).toFixed(3)})`); gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr;
      for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { g.save(); g.translate(ox, oy); g.fillRect(x - r, y - r, 2 * r, 2 * r); g.restore(); }
    }
  };
  // asphalte : granulats, taches, fissures et reprises de revêtement
  const asphaltH = canvas(512, 512, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 26000; k++) { const v = 90 + rnd() * 120 | 0; g.fillStyle = `rgb(${v},${v},${v})`; const r = 0.6 + rnd() * 1.6; g.fillRect(rnd() * w, rnd() * h, r, r); }
  });
  const asphaltTex = (base, light) => canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    blotches(g, w, h, 40, 30, 120, '0,0,0', 0.12);
    blotches(g, w, h, 30, 20, 90, '255,255,255', 0.05 * light);
    for (let k = 0; k < 30000; k++) { const v = rnd(); g.fillStyle = v > 0.5 ? `rgba(255,255,255,${(v - 0.5) * 0.22})` : `rgba(0,0,0,${v * 0.35})`; const r = 0.6 + rnd() * 1.4; g.fillRect(rnd() * w, rnd() * h, r, r); }
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1;
    for (let k = 0; k < 5; k++) { let x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); for (let q = 0; q < 12; q++) { x += (rnd() - 0.5) * 40; y += rnd() * 30; g.lineTo(x, y); } g.stroke(); }
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(rnd() * w, rnd() * h, 70 + rnd() * 80, 40 + rnd() * 60);
  });
  const tAsphalt = asphaltTex('#3a3c41', 1), tPit = asphaltTex('#4c4e54', 1.5);
  const nAsphalt = normalFrom(asphaltH, 2.2);
  // herbe : brins, touffes et bandes de tonte
  const grassBase = city ? '#8d8f8e' : '#4f8a3b';
  const grassTex = (stripes) => canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = grassBase; g.fillRect(0, 0, w, h);
    if (stripes) { g.fillStyle = 'rgba(255,255,190,0.06)'; g.fillRect(0, 0, w / 2, h); }
    blotches(g, w, h, 30, 20, 80, city ? '40,40,40' : '30,60,10', 0.18);
    blotches(g, w, h, 20, 15, 60, city ? '230,230,230' : '190,200,90', 0.1);
    for (let k = 0; k < (city ? 6000 : 22000); k++) {
      const x = rnd() * w, y = rnd() * h, l = 2 + rnd() * 5;
      const hue = city ? 0 : 85 + rnd() * 30, light = city ? 40 + rnd() * 30 : 20 + rnd() * 25;
      g.strokeStyle = `hsla(${hue},${city ? 0 : 45}%,${light}%,0.55)`; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 2, y - l); g.stroke();
    }
  });
  const tGrass = grassTex(true), tVerge = grassTex(false);
  // graviers : cailloux arrondis avec leur ombre
  const gravelH = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#404040'; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 2600; k++) { const v = 120 + rnd() * 135 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 1 + rnd() * 2.5, 1 + rnd() * 2, rnd() * 3, 0, 7); g.fill(); }
  });
  const tGravel = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#b9a47c'; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 2600; k++) {
      const l = 50 + rnd() * 35, x = rnd() * w, y = rnd() * h, rx = 1 + rnd() * 2.5, ry = 1 + rnd() * 2;
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(x + 0.8, y + 0.8, rx, ry, 0, 0, 7); g.fill();
      g.fillStyle = `hsl(${30 + rnd() * 15},${15 + rnd() * 20}%,${l}%)`; g.beginPath(); g.ellipse(x, y, rx, ry, rnd() * 3, 0, 7); g.fill();
    }
  });
  const nGravel = normalFrom(gravelH, 3);
  // rails : glissière en acier à double onde sur un socle, poteaux tous les 2 m, bandeau publicitaire
  const tWall = canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#6d7177'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c4122f'; g.fillRect(0, 2, w / 2, 34);
    g.fillStyle = '#1b3f9c'; g.fillRect(w / 2, 2, w / 2, 34);
    g.fillStyle = '#fff'; g.font = 'italic bold 26px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('APEX', w / 4, 20); g.fillText(T.def.nom.toUpperCase(), w * 3 / 4, 20);
    // deux ondes de glissière : bandes claires et sombres
    for (const [y0, hh] of [[46, 40]]) {
      const gr = g.createLinearGradient(0, y0, 0, y0 + hh);
      ['#5c6066', '#d9dde2', '#8a8f96', '#e8ebef', '#7a7f86', '#4c5056'].forEach((c, k, a) => gr.addColorStop(k / (a.length - 1), c));
      g.fillStyle = gr; g.fillRect(0, y0, w, hh);
    }
    for (let x = 0; x < w; x += 128) { g.fillStyle = '#2f3237'; g.fillRect(x + 4, 40, 8, 88); g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(x + 4, 40, 2, 88); }
    g.fillStyle = '#9a9ea3'; g.fillRect(0, 96, w, 32);
    blotches(g, w, h, 20, 6, 30, '60,40,20', 0.25); // salissures et rouille
  });
  const tCrowd = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#3a3f4a'; g.fillRect(0, 0, w, h);
    const cols = ['#e33', '#fc3', '#39f', '#fff', '#2b6', '#f70', '#ddd', '#f5a', '#222'];
    for (let y = 2; y < h; y += 5) for (let x = (y % 2) * 2; x < w; x += 4) {
      if (rnd() < 0.82) { g.fillStyle = cols[Math.floor(rnd() * cols.length)]; g.fillRect(x, y, 3, 4); }
    }
  }, 4);
  const lam = (o) => new THREE.MeshLambertMaterial(o);

  const put = (geo, mat, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = shadow;
    scene.add(m);
    return m;
  };
  const all = () => true;

  // --- relief : altitude de la piste la plus proche, pondérée par la distance
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, hAvg = 0, hMin = Infinity;
  for (let i = 0; i < T.n; i++) {
    x0 = Math.min(x0, T.x[i]); x1 = Math.max(x1, T.x[i]); z0 = Math.min(z0, T.z[i]); z1 = Math.max(z1, T.z[i]);
    hAvg += T.h[i] / T.n; hMin = Math.min(hMin, T.h[i]);
  }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const span = Math.max(x1 - x0, z1 - z0) + 4200;
  // bruit de valeur lissé : collines douces qui montent en s'éloignant du circuit
  const nseed = seed; // figé : le relief doit donner la même altitude à chaque appel
  const hash = (i, j) => { let h = (i * 374761393 + j * 668265263 + nseed) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const vnoise = (x, z) => {
    const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x, z, f0 = 1 / 900) => { let t = 0, amp = 0.5, f = f0; for (let o = 0; o < 4; o++) { t += amp * vnoise(x * f, z * f); amp *= 0.5; f *= 2.03; } return t; };
  const hills = (x, z, d) => {
    const a = Math.min(1, Math.max(0, (d - 160) / 900));
    if (a <= 0 || (city && z > z1 + 200)) return 0;
    return a * a * (3 - 2 * a) * (city ? 70 : 190) * Math.max(0, fbm(x, z) - 0.28);
  };
  // près de la piste, le sol suit exactement la portion la plus proche ; plus loin, il se fond
  // dans une moyenne pondérée des altitudes du circuit
  // Accélération : grille des échantillons de piste (cases de 40 m) pour trouver vite le plus proche,
  // et moyenne pondérée lointaine calculée sur une grille grossière puis interpolée.
  const CELL = 40, cells = new Map();
  for (let i = 0; i < T.n; i++) {
    const key = Math.floor(T.x[i] / CELL) * 65536 + Math.floor(T.z[i] / CELL);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
  }
  // plus proche échantillon dans un rayon de 3 cases (120 m) ; au-delà : null
  const near = (x, z) => {
    const cx0 = Math.floor(x / CELL), cz0 = Math.floor(z / CELL);
    let best = Infinity, bi = -1;
    for (let r = 0; r <= 3; r++) {
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
        const list = cells.get((cx0 + a) * 65536 + cz0 + b);
        if (!list) continue;
        for (const i of list) { const d2 = (x - T.x[i]) ** 2 + (z - T.z[i]) ** 2; if (d2 < best) { best = d2; bi = i; } }
      }
      if (bi >= 0 && Math.sqrt(best) < r * CELL) break;
    }
    return bi < 0 ? null : { i: bi, d: Math.sqrt(best) };
  };
  const CG = 56, cstep = span / CG, cgx = cx - span / 2, cgz = cz - span / 2;
  const coarseH = new Float32Array((CG + 1) ** 2), coarseD = new Float32Array((CG + 1) ** 2);
  for (let gz = 0; gz <= CG; gz++) for (let gx = 0; gx <= CG; gx++) {
    const x = cgx + gx * cstep, z = cgz + gz * cstep;
    let sw = 1 / (400 ** 3), sh = hAvg * sw, dmin = Infinity;
    for (let i = 0; i < T.n; i += 4) {
      const d2 = (x - T.x[i]) ** 2 + (z - T.z[i]) ** 2;
      if (d2 < dmin) dmin = d2;
      const q = d2 + 400, w = 1 / (q * Math.sqrt(q));
      sw += w; sh += w * T.h[i];
    }
    coarseH[gz * (CG + 1) + gx] = sh / sw; coarseD[gz * (CG + 1) + gx] = Math.sqrt(dmin);
  }
  const bilin = (arr, x, z) => {
    const fx = Math.max(0, Math.min(CG - 1e-6, (x - cgx) / cstep)), fz = Math.max(0, Math.min(CG - 1e-6, (z - cgz) / cstep));
    const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz, W = CG + 1;
    return arr[iz * W + ix] * (1 - u) * (1 - v) + arr[iz * W + ix + 1] * u * (1 - v) + arr[(iz + 1) * W + ix] * (1 - u) * v + arr[(iz + 1) * W + ix + 1] * u * v;
  };
  // près de la piste, le sol suit exactement la portion la plus proche ; plus loin, il se fond
  // dans la moyenne pondérée, puis dans les collines
  const heightAt = (x, z) => {
    const far = bilin(coarseH, x, z), nb = near(x, z);
    const d = nb ? nb.d : Math.max(120, bilin(coarseD, x, z));
    const hn = nb ? T.h[nb.i] : far;
    const t = Math.min(1, Math.max(0, (d - 60) / 140));
    return { h: hn + (far - hn) * t * t * (3 - 2 * t) + hills(x, z, d), d };
  };
  const res = mobile ? 140 : 220;
  const tg = new THREE.PlaneGeometry(span, span, res, res);
  tg.rotateX(-Math.PI / 2);
  tg.translate(cx, 0, cz);
  const tp = tg.attributes.position;
  for (let k = 0; k < tp.count; k++) {
    const { h, d } = heightAt(tp.getX(k), tp.getZ(k));
    // sous la piste, le terrain s'enfonce un peu : les bas-côtés et les rails le recouvrent
    tp.setY(k, h - (d < 50 ? 1.5 : d < 90 ? 1.5 * (90 - d) / 40 : 0));
  }
  // on creuse sous la piste et ses abords : aucun triangle du relief ne doit passer au-dessus
  const step = span / res, gx0 = cx - span / 2, gz0 = cz - span / 2;
  for (let i = 0; i < T.n; i++) {
    for (let d = -T.left[i] - 3; d <= T.right[i] + 3; d += 2.5) {
      const px = T.x[i] + T.nx[i] * d, pz = T.z[i] + T.nz[i] * d;
      const ix = Math.floor((px - gx0) / step), iz = Math.floor((pz - gz0) / step);
      for (let a = 0; a <= 1; a++) for (let b = 0; b <= 1; b++) {
        const vx = ix + a, vz = iz + b;
        if (vx < 0 || vz < 0 || vx > res || vz > res) continue;
        const k = vz * (res + 1) + vx;
        tp.setY(k, Math.min(tp.getY(k), T.h[i] - 1.5));
      }
    }
  }
  tg.computeVertexNormals();
  // teintes : prairies plus ou moins vertes, terre dans les pentes
  const tcol = new Float32Array(tp.count * 3), nrm = tg.attributes.normal;
  for (let k = 0; k < tp.count; k++) {
    const x = tp.getX(k), z = tp.getZ(k);
    const n = fbm(x + 5000, z, 1 / 260), steep = 1 - nrm.getY(k);
    let r = 0.85 + n * 0.35, g = 0.9 + n * 0.25, b = 0.8 + n * 0.2;
    if (steep > 0.08) { const e = Math.min(1, (steep - 0.08) * 5); r += e * 0.35; g -= e * 0.05; b -= e * 0.1; }
    if (city) { r = g = b = 0.85 + n * 0.3; }
    tcol[k * 3] = r; tcol[k * 3 + 1] = g; tcol[k * 3 + 2] = b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(tcol, 3));
  tGrass.repeat.set(span / 10, span / 10);
  put(tg, lam({ map: tGrass, vertexColors: true }));
  const far = put(new THREE.PlaneGeometry(16000, 16000), lam({ color: city ? 0x8a8c8b : 0x4a8338 }), false);
  far.rotation.x = -Math.PI / 2;
  far.position.set(cx, hMin - 8, cz); // toujours sous le point le plus bas du circuit
  const groundY = (x, z) => heightAt(x, z).h;

  // --- bas-côtés, bacs à graviers, piste, stands
  const vergeMat = lam({ map: tVerge });
  put(strip(T, all, i => -T.left[i] - 1, () => -HW, -0.02, 6, 6), vergeMat);
  put(strip(T, all, () => HW, i => T.right[i] + 1, -0.02, 6, 6), vergeMat);
  const gravelMat = new THREE.MeshStandardMaterial({ map: tGravel, normalMap: nGravel, roughness: 1 });
  put(strip(T, i => T.gravL[i], i => -(T.left[i] - 0.4), () => -(HW + 3), 0.0, 3, 3), gravelMat);
  put(strip(T, i => T.gravR[i], () => HW + 3, i => T.right[i] - 0.4, 0.0, 3, 3), gravelMat);
  const asphaltMat = new THREE.MeshStandardMaterial({ map: tAsphalt, normalMap: nAsphalt, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.88 });
  put(strip(T, all, () => -HW, () => HW, 0.02, 5, 5), asphaltMat);
  const inPitZone = i => T.pitOuter[i] > HW + 0.05;
  const pitMat = new THREE.MeshStandardMaterial({ map: tPit, normalMap: nAsphalt, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.85 });
  if (ps > 0) put(strip(T, inPitZone, () => HW - 0.05, i => T.pitOuter[i], 0.012, 5, 5), pitMat);
  else put(strip(T, inPitZone, i => -T.pitOuter[i], () => -HW + 0.05, 0.012, 5, 5), pitMat);

  // --- gomme sur la trajectoire
  put(strip(T, all, i => line.off[i] - 1.3, i => line.off[i] + 1.3, 0.035, 2.6, 8),
    new THREE.MeshBasicMaterial({
      transparent: true, depthWrite: false, opacity: 0.85,
      map: canvasTex(64, 8, (g, w, h) => {
        const gr = g.createLinearGradient(0, 0, w, 0);
        gr.addColorStop(0, 'rgba(8,8,10,0)'); gr.addColorStop(0.5, 'rgba(8,8,10,0.34)'); gr.addColorStop(1, 'rgba(8,8,10,0)');
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
      }),
    }), true);

  // --- lignes blanches
  const white = new THREE.MeshBasicMaterial({ color: 0xeeeeee });
  const relOf = i => T.rel(i * T.ds);
  const inWall = i => relOf(i) > PIT.wall0 && relOf(i) < PIT.wall1;
  const side = (u0, u1) => (ps > 0 ? [() => u0, () => u1] : [() => -u1, () => -u0]); // bande du côté des stands
  put(strip(T, all, () => -HW, () => -HW + 0.2, 0.045, 1, 1), white, false);
  put(strip(T, all, () => HW - 0.2, () => HW, 0.045, 1, 1), white, false);
  put(strip(T, inWall, ...side(PIT.boxD - 2.6, PIT.boxD - 2.4), 0.04, 1, 1), white, false);
  put(strip(T, inWall, ...side(PIT.wallD + 1.1, PIT.wallD + 1.25), 0.04, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffd12e }), false);

  // --- vibreurs
  const RED = new THREE.Color(0xd21a1a), WHITE = new THREE.Color(0xf4f4f4);
  const kerbH = canvas(64, 64, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#202020'); gr.addColorStop(0.5, '#e0e0e0'); gr.addColorStop(1, '#202020'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  const tKerb = canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); blotches(g, w, h, 12, 4, 16, '0,0,0', 0.25); });
  const nKerb = normalFrom(kerbH, 4);
  const kerbMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: tKerb, normalMap: nKerb, roughness: 0.6 });
  const kcol = i => (Math.floor(i / 2) % 2 ? RED : WHITE);
  const notPit = sd => i => !(sd === ps && inPitZone(i));
  put(strip(T, i => T.kerb[i] && notPit(-1)(i), () => -(HW + KERB), () => -HW, 0.04, 1, 1, kcol), kerbMat);
  put(strip(T, i => T.kerb[i] && notPit(1)(i), () => HW, () => HW + KERB, 0.04, 1, 1, kcol), kerbMat);

  // --- rails (enfoncés dans le sol pour ne laisser aucun jour sous eux)
  const wallMat = new THREE.MeshStandardMaterial({ map: tWall, side: THREE.DoubleSide, metalness: 0.35, roughness: 0.55 });
  put(wall(T, all, i => -T.left[i], 1.1, 8, 3), wallMat);
  put(wall(T, all, i => T.right[i], 1.1, 8, 3), wallMat);

  // --- grillages de sécurité
  const tFence = canvasTex(64, 64, (g, w, h) => {
    g.strokeStyle = 'rgba(40,44,50,0.9)'; g.lineWidth = 2;
    for (let k = -w; k < w * 2; k += 8) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + h, h); g.moveTo(k, h); g.lineTo(k + h, 0); g.stroke(); }
    g.fillStyle = '#23272e'; g.fillRect(0, 0, 3, h);
  });
  const fenceMat = new THREE.MeshBasicMaterial({ map: tFence, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, depthWrite: false });
  const fenceGeo = (test, d) => { const g = wall(T, test, d, 4.2, 4); g.translate(0, 1.1, 0); return g; };
  const nearStart = i => Math.abs(relOf(i)) < 260;
  const standSide = -ps; // les tribunes font face aux stands
  put(fenceGeo(i => (city || (nearStart(i) && standSide < 0)) && notPit(-1)(i), i => -T.left[i]), fenceMat, false);
  put(fenceGeo(i => (city || (nearStart(i) && standSide > 0)) && notPit(1)(i), i => T.right[i]), fenceMat, false);

  // --- muret des stands
  const lowMat = lam({ color: 0xcfd3d8, side: THREE.DoubleSide });
  put(wall(T, inWall, () => ps * (PIT.wallD - 0.5), 0.95, 8, 0.5), lowMat);
  put(wall(T, inWall, () => ps * (PIT.wallD + 0.5), 0.95, 8, 0.5), lowMat);
  put(strip(T, inWall, ...side(PIT.wallD - 0.5, PIT.wallD + 0.5), 0.95, 1, 1), lowMat);

  // Objet posé à plat sur la piste : w le long de la piste, d en travers
  const flat = (w, d, mat, s, off, y = 0.05) => {
    const p = T.posAt(s, off);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.set(-Math.PI / 2, 0, -p.psi);
    m.position.set(p.x, p.y + y, p.z);
    m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  // Boîte orientée le long de la piste, y compté depuis la piste
  const block = (w, h, d, mat, s, off, y, parent = scene) => {
    const p = T.posAt(s, off);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(p.x, p.y + y, p.z);
    m.rotation.y = -p.psi;
    parent.add(m);
    return m;
  };

  // --- ligne de départ et grille
  const checker = canvasTex(16, 128, (g) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 2; x++) {
      g.fillStyle = (x + y) % 2 ? '#111' : '#f2f2f2';
      g.fillRect(x * 8, y * 8, 8, 8);
    }
  });
  checker.magFilter = THREE.NearestFilter;
  flat(1.2, HW * 2, new THREE.MeshBasicMaterial({ map: checker }), 0, 0);
  for (let k = 0; k < 20; k++) {
    const g = T.gridSlot(k);
    flat(0.22, 2.6, white, g.s + 3.0, g.d, 0.046);
    flat(1.4, 0.16, white, g.s + 2.3, g.d - 1.3, 0.046);
    flat(1.4, 0.16, white, g.s + 2.3, g.d + 1.3, 0.046);
  }

  // --- portique et feux de départ
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.7 });
  const outerPost = -ps * (HW + 2.2), pitPost = ps * PIT.wallD;
  block(0.5, 7.4, 0.5, dark, 7, outerPost, 3.7).castShadow = true;
  block(0.5, 7.4, 0.5, dark, 7, pitPost, 3.7).castShadow = true;
  block(0.7, 0.7, Math.abs(pitPost - outerPost) + 0.6, dark, 7, (pitPost + outerPost) / 2, 7.2);
  block(0.4, 1.3, 7.2, dark, 6.7, 0, 6.2);
  const lamps = [];
  for (let k = 0; k < 5; k++) {
    const p = T.posAt(6.4, (k - 2) * 1.35);
    const mat = new THREE.MeshBasicMaterial({ color: 0x2a0606 });
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 10), mat);
    m.position.set(p.x, p.y + 6.2, p.z);
    scene.add(m);
    lamps.push(mat);
  }

  // --- bâtiment des stands et emplacements
  const concrete = lam({ color: 0xbfc4ca });
  const glass = new THREE.MeshStandardMaterial({ color: 0x27303d, roughness: 0.2, metalness: 0.6 });
  const sMid = (T.boxS(0) + T.boxS(9)) / 2, bLen = T.boxS(9) - T.boxS(0) + 22;
  const building = T.pitRoom > 2 * (PIT.outer + 14); // pas de bâtiment s'il empiéterait sur une autre portion
  if (building) {
    block(bLen, 5.2 + 3, 11, concrete, sMid, ps * (PIT.outer + 7), 2.6 - 1.5).castShadow = true;
    block(bLen + 3, 0.4, 13.5, dark, sMid, ps * (PIT.outer + 6.5), 5.4);
    block(bLen, 2.6, 8, glass, sMid, ps * (PIT.outer + 8), 6.9);
    block(bLen + 2, 0.3, 10, dark, sMid, ps * (PIT.outer + 8), 8.3);
  }
  const boxMarks = [];
  TEAMS.forEach((tm, k) => {
    const s = T.boxS(k);
    if (building) {
      block(PIT.sp - 3, 3.4, 0.3, dark, s, ps * (PIT.outer + 1.45), 1.8);
      block(PIT.sp - 3, 0.7, 0.35, new THREE.MeshBasicMaterial({ color: tm.c1 }), s, ps * (PIT.outer + 1.42), 4.0);
    }
    const mat = new THREE.MeshBasicMaterial({ color: tm.c1, transparent: true, opacity: 0.55 });
    flat(Math.min(7, PIT.sp - 1), 4.4, mat, s, ps * PIT.boxD, 0.03);
    boxMarks.push(mat);
  });
  // repère lumineux au-dessus du box du joueur
  const beacon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 9, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffe14a, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  beacon.visible = false;
  scene.add(beacon);

  // --- tribunes : gradins en marches garnis de public, toit sur poteaux, panneaux publicitaires
  const crowdMat = lam({ map: tCrowd });
  const pillarGeo = new THREE.CylinderGeometry(0.25, 0.3, 1, 8);
  const stand = (s, sd, len, tiers) => {
    const i = T.idx(s);
    const off = sd * ((sd < 0 ? T.left[i] : T.right[i]) + 6);
    const p = T.posAt(s, off);
    const g = new THREE.Group();
    g.position.set(p.x, Math.min(p.y, T.h[i]), p.z);
    g.rotation.y = -p.psi;
    const depth = 1.3, rise = 0.85;
    // chaque marche est un bloc : dessus et face avant couverts de spectateurs
    for (let k = 0; k < tiers; k++) {
      const h = 1.4 + k * rise;
      const geo = new THREE.BoxGeometry(len, h + 3, depth);
      const uv = geo.attributes.uv;
      for (let q = 0; q < uv.count; q++) uv.setX(q, uv.getX(q) * len / 10);
      const m = new THREE.Mesh(geo, [concrete, concrete, crowdMat, concrete, crowdMat, crowdMat]);
      m.position.set(0, (h - 3) / 2, sd * (k * depth + depth / 2));
      m.receiveShadow = true;
      g.add(m);
    }
    const topH = 1.4 + tiers * rise, back = sd * (tiers * depth + 0.3);
    // mur arrière, toit incliné vers la piste, poteaux
    const wallB = new THREE.Mesh(new THREE.BoxGeometry(len, topH + 8, 0.4), concrete);
    wallB.position.set(0, (topH + 8) / 2 - 3, back);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(len + 4, 0.35, tiers * depth + 4), dark);
    roof.position.set(0, topH + 5.5, sd * (tiers * depth / 2 - 0.5));
    roof.rotation.x = sd * 0.07;
    roof.castShadow = true;
    g.add(wallB, roof);
    for (let x = -len / 2; x <= len / 2 + 0.1; x += 20) {
      const pl = new THREE.Mesh(pillarGeo, dark);
      pl.scale.y = topH + 8.5;
      pl.position.set(x, (topH + 8.5) / 2 - 3, back - sd * 0.4);
      g.add(pl);
    }
    // bandeau publicitaire au bas des gradins
    const adGeo = new THREE.BoxGeometry(len, 1.2, 0.2);
    for (let q = 0; q < adGeo.attributes.uv.count; q++) adGeo.attributes.uv.setX(q, adGeo.attributes.uv.getX(q) * len / 8);
    const ad = new THREE.Mesh(adGeo, wallMat);
    ad.position.set(0, 0.6, -sd * 0.2);
    g.add(ad);
    scene.add(g);
  };
  const roomOn = (i, sd) => (sd < 0 ? T.roomL[i] : T.roomR[i]);
  const fits = (i, sd, tiers) => roomOn(i, sd) > 2 * ((sd < 0 ? T.left[i] : T.right[i]) + 8 + tiers * 1.3);
  // la grande tribune face aux stands
  for (const s of [-130, -20, 90]) {
    const i = T.idx(s);
    if (Math.abs(T.k[i]) < 0.004 && fits(i, standSide, 14)) stand(s, standSide, 100, 14);
  }
  // à l'extérieur des gros freinages, là où le public se masse (et où il y a la place)
  const spots = [];
  for (let i = 0; i < T.n; i++) {
    const drop = prof[i] - prof[(i + 60) % T.n];
    if (drop > 20 && prof[i] >= prof[(i - 1 + T.n) % T.n]) {
      let m = i;
      for (let k = 0; k < 120; k++) if (prof[(i + k) % T.n] < prof[m]) m = (i + k) % T.n;
      spots.push({ i: m, w: drop });
      i += 60;
    }
  }
  // puis les virages les plus serrés
  for (let i = 0; i < T.n; i++) {
    const c = Math.abs(T.k[i]);
    if (c > 0.012 && c >= Math.abs(T.k[(i + 1) % T.n]) && c > Math.abs(T.k[(i - 1 + T.n) % T.n])) spots.push({ i, w: c * 1000 });
  }
  spots.sort((a, b) => b.w - a.w);
  const used = [];
  for (const { i } of spots) {
    if (used.length >= 12 || used.some(j => Math.abs(T.delta(i * T.ds, j * T.ds)) < 220)) continue;
    const sd = T.k[i] > 0 ? -1 : 1;
    if (T.pitW(T.rel(i * T.ds)) > 0 || Math.abs(T.rel(i * T.ds)) < 200) continue;
    const tiers = fits(i, sd, 10) ? 10 : fits(i, sd, 6) ? 6 : 0;
    if (!tiers) continue;
    used.push(i);
    stand(i * T.ds, sd, Math.abs(T.k[i]) > 0.02 ? 50 : 80, tiers);
  }

  // --- panneaux de freinage (150 / 100 / 50 m)
  const boardTex = txt => canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#f5f5f5'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#111'; g.font = 'bold 34px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(txt, w / 2, h / 2 + 2);
  });
  const boards = [150, 100, 50].map(d => new THREE.MeshBasicMaterial({ map: boardTex(String(d)), side: THREE.DoubleSide }));
  for (let i = 0; i < T.n; i++) {
    // début d'un gros freinage : la vitesse limite se met à chuter nettement
    const j = (i + 1) % T.n, b = (i - 1 + T.n) % T.n;
    const dec = prof[i] - prof[(i + 40) % T.n];
    if (!(prof[j] < prof[i] - 0.25 && prof[b] <= prof[i] + 0.05 && dec > 14)) continue;
    let m = i;
    for (let k = 0; k < 150; k++) if (prof[(i + k) % T.n] < prof[m]) m = (i + k) % T.n;
    let turn = m;
    while (Math.abs(line.k[turn]) > 0.004 && turn !== i) turn = (turn - 1 + T.n) % T.n;
    const sd = T.k[m] > 0 ? -1 : 1;
    [150, 100, 50].forEach((d, q) => {
      const s = turn * T.ds - d, off = sd * (HW + 3.2);
      const p = T.posAt(s, off);
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), boards[q]);
      pl.position.set(p.x, p.y + 1.35, p.z);
      pl.rotation.y = -p.psi - Math.PI / 2;
      scene.add(pl);
      block(0.12, 0.8, 0.12, dark, s, off, 0.4);
    });
    i += 60;
  }

  // Distance au circuit la plus faible (échantillonnage grossier)
  const nearest = (x, z) => { const nb = near(x, z); return nb ? nb.d : Math.max(120, bilin(coarseD, x, z)); };
  const mtx = new THREE.Matrix4(), col = new THREE.Color();
  const area = () => [x0 - 900 + rnd() * (x1 - x0 + 1800), z0 - 900 + rnd() * (z1 - z0 + 1800)];

  if (city) {
    // --- immeubles de la ville, au ras des rails
    const tWin = canvasTex(64, 128, (g, w, h) => {
      g.fillStyle = '#e8e2d6'; g.fillRect(0, 0, w, h);
      for (let y = 6; y < h; y += 16) for (let x = 5; x < w; x += 14) {
        g.fillStyle = rnd() < 0.5 ? '#3d4a5c' : '#5b6f86'; g.fillRect(x, y, 8, 10);
      }
    });
    const spots = [];
    let tries = 0;
    while (spots.length < (mobile ? 320 : 520) && tries++ < 30000) {
      const [x, z] = area();
      const dist = nearest(x, z);
      if (dist < 26 || dist > 420) continue;
      spots.push([x, z, 12 + rnd() * 14, 12 + rnd() * 22 + (dist > 120 ? 25 * rnd() : 0), rnd() * 3]);
    }
    const boxGeo = new THREE.BoxGeometry(1, 1, 1); boxGeo.translate(0, 0.5, 0);
    const blocks = new THREE.InstancedMesh(boxGeo, lam({ map: tWin }), spots.length);
    const q = new THREE.Quaternion(), e = new THREE.Euler(), scl = new THREE.Vector3(), pos = new THREE.Vector3();
    spots.forEach(([x, z, w, h, r], k) => {
      mtx.compose(pos.set(x, groundY(x, z) - 3, z), q.setFromEuler(e.set(0, r, 0)), scl.set(w, h + 3, w * (0.7 + rnd() * 0.6)));
      blocks.setMatrixAt(k, mtx);
      blocks.setColorAt(k, col.setHSL(0.08 + rnd() * 0.08, 0.25, 0.75 + rnd() * 0.2));
    });
    blocks.castShadow = true; blocks.receiveShadow = true;
    scene.add(blocks);
    // la mer au sud
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(9000, 3000),
      new THREE.MeshStandardMaterial({ color: 0x1f5f8a, roughness: 0.15, metalness: 0.2 }));
    sea.rotation.x = -Math.PI / 2; sea.position.set(cx, hMin - 6, z1 + 1700);
    scene.add(sea);
  } else {
    // --- arbres
    const spots = [];
    let tries = 0;
    while (spots.length < (mobile ? 1600 : 3600) && tries++ < 60000) {
      const [x, z] = area();
      const dist = nearest(x, z);
      if (dist < 55) continue;
      if (rnd() < 0.35 && dist < 250) continue;
      spots.push([x, z, 0.7 + rnd() * 0.9]);
    }
    // deux plans croisés portant un arbre peint : un feuillu et un conifère
    const cross = () => {
      const a = new THREE.PlaneGeometry(1, 1); a.translate(0, 0.5, 0);
      const b = a.clone(); b.rotateY(Math.PI / 2);
      const g = new THREE.BufferGeometry();
      for (const key of ['position', 'normal', 'uv']) {
        const A = a.attributes[key], B = b.attributes[key];
        const arr = new Float32Array(A.array.length + B.array.length);
        arr.set(A.array); arr.set(B.array, A.array.length);
        g.setAttribute(key, new THREE.BufferAttribute(arr, A.itemSize));
      }
      const ia = Array.from(a.index.array), n = a.attributes.position.count;
      g.setIndex(ia.concat(ia.map(v => v + n)));
      return g;
    };
    const treeTex = conifer => canvasTex(128, 256, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#4a3222'; g.fillRect(w / 2 - 5, h * 0.72, 10, h * 0.28);
      if (conifer) {
        for (let k = 0; k < 7; k++) {
          const y = h * (0.1 + k * 0.1), half = w * (0.12 + k * 0.055);
          g.fillStyle = `hsl(${128 + rnd() * 16} ${38 + rnd() * 10}% ${16 + k * 2}%)`;
          g.beginPath(); g.moveTo(w / 2, y - h * 0.08); g.lineTo(w / 2 + half, y + h * 0.1); g.lineTo(w / 2 - half, y + h * 0.1); g.fill();
        }
      } else {
        for (let k = 0; k < 26; k++) {
          const x = w / 2 + (rnd() - 0.5) * w * 0.62, y = h * (0.18 + rnd() * 0.5), r = 14 + rnd() * 22;
          const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.3, 1, x, y, r);
          gr.addColorStop(0, `hsl(${95 + rnd() * 25} 45% 42%)`); gr.addColorStop(1, `hsl(${100 + rnd() * 20} 50% 18%)`);
          g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        }
      }
    }, 4);
    const geo = cross();
    const kinds = [treeTex(true), treeTex(false)].map(map => new THREE.InstancedMesh(geo,
      new THREE.MeshLambertMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide }), spots.length));
    const count = [0, 0];
    spots.forEach(([x, z, s]) => {
      const t = rnd() < 0.55 ? 0 : 1, hgt = (t ? 11 : 14) * s, wid = (t ? 10 : 7) * s;
      mtx.makeRotationY(rnd() * Math.PI).scale(new THREE.Vector3(wid, hgt, wid)).setPosition(x, groundY(x, z) - 0.4, z);
      kinds[t].setMatrixAt(count[t], mtx);
      kinds[t].setColorAt(count[t]++, col.setHSL(0, 0, 0.8 + rnd() * 0.35));
    });
    kinds.forEach((m, t) => { m.count = count[t]; scene.add(m); });
  }

  // --- nuages et soleil
  const tCloud = canvasTex(128, 64, (g, w, h) => {
    for (let k = 0; k < 14; k++) {
      const x = 20 + rnd() * (w - 40), y = 22 + rnd() * 20, r = 10 + rnd() * 16;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
  });
  for (let k = 0; k < 26; k++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tCloud, fog: false, depthWrite: false, opacity: 0.8 + rnd() * 0.2 }));
    const a = rnd() * Math.PI * 2, r = 600 + rnd() * 1800;
    sp.position.set(cx + Math.cos(a) * r, hAvg + 260 + rnd() * 260, cz + Math.sin(a) * r);
    sp.scale.set(500 + rnd() * 500, 180 + rnd() * 120, 1);
    scene.add(sp);
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    fog: false, depthWrite: false, blending: THREE.AdditiveBlending,
    map: canvasTex(64, 64, (g) => {
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,250,235,1)'); gr.addColorStop(0.2, 'rgba(255,240,210,0.7)'); gr.addColorStop(1, 'rgba(255,230,190,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    }),
  }));
  glow.scale.set(700, 700, 1);
  scene.add(glow);

  // Contrôle : de combien le relief dépasse-t-il la piste au pire (coins de maille, par prudence)
  const terrainCheck = () => {
    let worst = -Infinity, at = 0;
    for (let i = 0; i < T.n; i += 2) for (let d = -HW; d <= HW; d += 2) {
      const px = T.x[i] + T.nx[i] * d, pz = T.z[i] + T.nz[i] * d;
      const ix = Math.floor((px - gx0) / step), iz = Math.floor((pz - gz0) / step);
      for (let a = 0; a <= 1; a++) for (let b = 0; b <= 1; b++) {
        const k = (iz + b) * (res + 1) + ix + a;
        if (k < 0 || k >= tp.count) continue;
        const e = tp.getY(k) - T.h[i];
        if (e > worst) { worst = e; at = i * T.ds; }
      }
    }
    return { worst, at, gridOk: Math.abs(tp.getX(res + 2) - (gx0 + step)) < 0.01 && Math.abs(tp.getZ(res + 2) - (gz0 + step)) < 0.01 };
  };

  return {
    scene, terrainCheck,
    // nombre de feux rouges allumés
    setLights(n) { lamps.forEach((m, k) => m.color.set(k < n ? 0xff1b1b : 0x2a0606)); },
    // met en avant le box du joueur
    setPlayerBox(team) {
      const p = T.posAt(T.boxS(team), ps * PIT.boxD);
      beacon.position.set(p.x, p.y + 4.5, p.z);
      beacon.visible = true;
      boxMarks.forEach((m, k) => { m.opacity = k === team ? 0.95 : 0.4; });
    },
    // l'ombre du soleil, le ciel et le halo suivent le point regardé
    follow(x, y, z) {
      sun.target.position.set(x, y, z);
      sun.position.set(x + SUN_DIR.x * 150, y + SUN_DIR.y * 150, z + SUN_DIR.z * 150);
      sky.position.set(x, y, z);
      glow.position.set(x + SUN_DIR.x * 3800, y + SUN_DIR.y * 3800, z + SUN_DIR.z * 3800);
    },
    dispose() {
      scene.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of ms) { if (m.map) m.map.dispose(); m.dispose(); }
      });
    },
  };
}
