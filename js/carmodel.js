// Monoplace en volumes simples. L'avant pointe vers +x, l'origine est au sol sous le centre de gravité.

import * as THREE from 'three';
import { CAR, COMPOUNDS } from './config.js';

const carbon = new THREE.MeshPhysicalMaterial({ color: 0x16171a, roughness: 0.45, metalness: 0.2, clearcoat: 0.4, clearcoatRoughness: 0.3 });
// flanc de pneu : gomme mate, liseré de la couleur du composé et inscriptions claires
function sidewallTexture(stripe) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#18181b'; g.fillRect(0, 0, 1024, 128);
  g.fillStyle = stripe; g.fillRect(0, 4, 1024, 4); g.fillRect(0, 120, 1024, 4);
  g.fillStyle = '#cfd2d6'; g.font = 'bold 15px sans-serif'; g.textBaseline = 'middle';
  for (let k = 0; k < 4; k++) {
    g.fillText('APEX  COURSE', k * 256 + 40, 14);
    g.fillText('APEX  COURSE', k * 256 + 168, 114);
  }
  g.fillStyle = 'rgba(255,255,255,0.05)';
  for (let y = 22; y < 106; y += 4) g.fillRect(0, y, 1024, 1);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
// un matériau de pneu par composé, partagé par toutes les voitures
const TYRES = Object.fromEntries(Object.entries(COMPOUNDS).map(([k, c]) => [k, new THREE.MeshStandardMaterial({ map: sidewallTexture(c.couleur), roughness: 0.9 })]));
const tyreMat = TYRES.M;
const rimMat = new THREE.MeshStandardMaterial({ color: 0x2b2d33, roughness: 0.35, metalness: 0.8 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.6 });

// Volume arrondi : silhouette de profil (plan x, y) lissée, extrudée sur la largeur avec des bords
// adoucis. taper(x, y) resserre la largeur le long de la voiture.
// Normales lissées : chaque sommet moyenne les faces voisines qui ne font pas un angle vif
// (> 55°) avec la sienne. Les surfaces paraissent courbes, les arêtes nettes restent nettes.
function smoothNormals(geo) {
  const pos = geo.attributes.position, n = pos.count;
  const face = new Float32Array(n * 3), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    c.sub(b); a.sub(b); c.cross(a).normalize();
    for (let k = 0; k < 3; k++) face.set([c.x, c.y, c.z], (i + k) * 3);
  }
  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  const out = new Float32Array(n * 3), cos = Math.cos(55 * Math.PI / 180);
  for (const list of groups.values()) for (const i of list) {
    let x = 0, y = 0, z = 0;
    for (const j of list) {
      const d = face[i * 3] * face[j * 3] + face[i * 3 + 1] * face[j * 3 + 1] + face[i * 3 + 2] * face[j * 3 + 2];
      if (d >= cos) { x += face[j * 3]; y += face[j * 3 + 1]; z += face[j * 3 + 2]; }
    }
    const l = Math.hypot(x, y, z) || 1;
    out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

function sideBody(pts, width, bevel, taper, smooth = true) {
  const v = pts.map(([x, y]) => new THREE.Vector2(x, y));
  const shape = new THREE.Shape(smooth ? new THREE.SplineCurve([...v, v[0]]).getPoints(40) : v);
  const depth = Math.max(0.002, width - 2 * bevel);
  let g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 8 });
  g.translate(0, 0, -depth / 2);
  if (taper) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * taper(p.getX(i), p.getY(i)));
  }
  if (g.index) g = g.toNonIndexed();
  smoothNormals(g);
  return g;
}
const lerp = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));

// Profil d'aileron (corde 1, épaisseur ~7 %), à mettre à l'échelle
const FOIL = [[0, 0], [0.08, 0.05], [0.3, 0.075], [0.65, 0.05], [1, 0.005], [0.7, 0.005], [0.35, 0.0], [0.1, -0.012]];
const foil = (chord, span) => sideBody(FOIL.map(([x, y]) => [x * chord, y * chord]), span, 0.004);

// Géométries partagées par toutes les voitures (construites une fois)
let G = null;
function geometries() {
  if (G) return G;
  G = {
    // coque et nez d'un seul tenant, qui s'affine vers l'avant
    tub: sideBody([[-0.3, 0.14], [1.0, 0.13], [2.2, 0.15], [2.95, 0.19], [3.2, 0.26], [2.95, 0.34], [2.2, 0.43], [1.5, 0.53], [1.05, 0.64], [0.7, 0.67], [0.15, 0.63], [-0.3, 0.57]],
      0.66, 0.08, x => (x < 1 ? 1 : lerp(1, 0.38, (x - 1) / 2.2))),
    pod: sideBody([[-1.5, 0.14], [0.45, 0.14], [0.62, 0.3], [0.6, 0.5], [0.3, 0.57], [-0.4, 0.5], [-1.1, 0.38], [-1.55, 0.24]],
      0.46, 0.1, x => (x < -0.5 ? lerp(1, 0.55, (-0.5 - x)) : 1)),
    cover: sideBody([[-2.35, 0.3], [-1.5, 0.37], [-0.6, 0.56], [-0.15, 0.72], [0.02, 0.95], [0.14, 1.01], [-0.3, 1.01], [-0.9, 0.8], [-1.8, 0.55], [-2.35, 0.45]],
      0.54, 0.1, (x, y) => (x < -0.4 ? lerp(1, 0.35, (-0.4 - x) / 1.9) : 1) * (y > 0.8 ? lerp(1, 0.55, (y - 0.8) / 0.2) : 1)),
    floor: sideBody([[-2.0, 0.07], [2.0, 0.07], [2.1, 0.1], [-2.0, 0.1]], 1.46, 0.02, x => (x > 1.2 ? lerp(1, 0.55, (x - 1.2) / 0.9) : 1), false),
    diffuser: sideBody([[-2.45, 0.08], [-1.8, 0.08], [-1.8, 0.14], [-2.45, 0.3]], 1.1, 0.02, null, false),
    fwMain: foil(0.5, 0.92),
    fwFlap: foil(0.26, 0.9),
    fwPlate: sideBody([[2.72, 0.05], [3.32, 0.05], [3.3, 0.24], [2.8, 0.3]], 0.03, 0.008),
    rwMain: foil(0.42, 1.0),
    rwFlap: foil(0.26, 0.98),
    rwBeam: foil(0.22, 0.9),
    rwPlate: sideBody([[-2.72, 0.42], [-2.08, 0.42], [-2.05, 1.08], [-2.7, 1.12]], 0.03, 0.01),
    pylon: sideBody([[-2.28, 0.36], [-2.12, 0.36], [-2.12, 0.9], [-2.28, 0.9]], 0.05, 0.015, null, false),
    fin: sideBody([[-1.9, 0.62], [-0.2, 0.98], [0.0, 1.0], [-0.3, 1.02], [-1.95, 0.9]], 0.02, 0.006),
    halo: (() => { const g = new THREE.TorusGeometry(0.3, 0.028, 12, 32, Math.PI); g.rotateX(Math.PI / 2); g.rotateY(Math.PI / 2); return g; })(),
    pillar: new THREE.CylinderGeometry(0.018, 0.024, 0.2, 10),
    helmet: new THREE.SphereGeometry(0.135, 24, 16),
    visor: (() => { const g = new THREE.SphereGeometry(0.137, 24, 8, -0.9, 1.8, 1.2, 0.45); g.rotateY(Math.PI / 2); return g; })(),
    intake: new THREE.CapsuleGeometry(0.08, 0.1, 6, 12),
    mirror: new THREE.CapsuleGeometry(0.035, 0.08, 4, 10),
    arm: new THREE.CylinderGeometry(0.015, 0.015, 1, 6),
    stripe: (r) => new THREE.TorusGeometry(r * 0.8, 0.014, 6, 32),
    // livrée : bande sur le dessus de la coque et du nez, flancs des pontons
    spine: sideBody([[-0.3, 0.575], [0.15, 0.645], [0.7, 0.685], [1.05, 0.655], [1.5, 0.548], [2.2, 0.448], [2.95, 0.358], [3.1, 0.3],
      [2.95, 0.33], [2.2, 0.42], [1.5, 0.52], [1.05, 0.625], [0.7, 0.655], [0.15, 0.615], [-0.3, 0.545]], 0.2, 0.01, x => (x < 1 ? 1 : lerp(1, 0.4, (x - 1) / 2.2)), false),
    podFlash: sideBody([[-1.15, 0.395], [-0.4, 0.512], [0.3, 0.582], [0.6, 0.512], [0.6, 0.48], [0.3, 0.55], [-0.4, 0.48], [-1.15, 0.365]], 0.34, 0.01, x => (x < -0.5 ? lerp(1, 0.6, -0.5 - x) : 1), false),
    inlet: (() => { const q = new THREE.CapsuleGeometry(0.1, 0.22, 6, 14); q.scale(0.35, 1, 1.4); return q; })(),
    rollhoop: (() => { const q = new THREE.TorusGeometry(0.11, 0.025, 8, 20, Math.PI); return q; })(),
    helmetBand: (() => { const q = new THREE.TorusGeometry(0.136, 0.014, 8, 32); q.rotateX(Math.PI / 2); return q; })(),
    rimRing: (r) => new THREE.TorusGeometry(r * 0.48, 0.012, 6, 28),
    number: new THREE.PlaneGeometry(0.34, 0.17),
  };
  G.rimRingT = G.rimRing(0.36);
  // pneu bombé : profil tourné autour de l'axe de la roue
  const tyre = (r, w) => {
    const h = w / 2, pts = [[r * 0.62, -h], [r * 0.9, -h], [r * 0.97, -h + 0.02], [r, -h + 0.06], [r, h - 0.06], [r * 0.97, h - 0.02], [r * 0.9, h], [r * 0.62, h]];
    const g = new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 36);
    g.rotateX(Math.PI / 2);
    return g;
  };
  const rim = (r, w) => { const g = new THREE.CylinderGeometry(r * 0.62, r * 0.62, w - 0.02, 28); g.rotateX(Math.PI / 2); return g; };
  G.tyreF = tyre(0.36, 0.31); G.tyreR = tyre(0.36, 0.4);
  G.rimF = rim(0.36, 0.31); G.rimR = rim(0.36, 0.4);
  G.stripeT = G.stripe(0.36);
  return G;
}

// Numéro de course peint sur un fond transparent
function numberTexture(num, color) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'italic bold 52px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,0.6)'; g.strokeText(String(num), 64, 34);
  g.fillStyle = color; g.fillText(String(num), 64, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Regroupe les pièces fixes d'un même matériau en un seul objet : beaucoup moins d'appels de dessin
function mergeStatic(body, keep) {
  body.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(body.matrixWorld).invert(), byMat = new Map();
  for (const m of [...body.children]) {
    if (!m.isMesh || keep.has(m)) continue;
    const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    if (!byMat.has(m.material)) byMat.set(m.material, []);
    byMat.get(m.material).push(geo);
    body.remove(m);
  }
  const made = [];
  for (const [mat, list] of byMat) {
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
      const size = name === 'uv' ? 2 : 3;
      const arr = new Float32Array(list.reduce((n, q) => n + q.attributes.position.count * size, 0));
      let o = 0;
      for (const q of list) { const a = q.attributes[name]; if (a) arr.set(a.array, o); o += q.attributes.position.count * size; q.dispose(); }
      g.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    body.add(mesh);
    made.push(g);
  }
  return made;
}

export function createCarModel(c1, c2, helmetColor, num = 1) {
  const g = geometries();
  const group = new THREE.Group(), body = new THREE.Group();
  group.rotation.order = 'YZX'; // cap, puis tangage dans l'axe de la voiture
  group.add(body);
  // peinture vernie : le reflet du ciel glisse sur la carrosserie
  const paint = new THREE.MeshPhysicalMaterial({ color: c1, roughness: 0.35, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.06 });
  const accent = new THREE.MeshPhysicalMaterial({ color: c2, roughness: 0.35, metalness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = body) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  add(g.floor, carbon);
  add(g.diffuser, carbon);
  add(g.tub, paint);
  for (const s of [-1, 1]) add(g.pod, paint, 0, 0, s * 0.52);
  add(g.cover, paint);
  add(g.fin, accent);
  add(g.spine, accent, 0, 0.068, 0); // le chanfrein de la coque la gonfle de ~6 cm
  for (const s of [-1, 1]) {
    add(g.podFlash, accent, 0, 0.085, s * 0.52);
    add(g.inlet, darkMat, 0.58, 0.4, s * 0.52);
    add(g.mirror, carbon, 0.72, 0.66, s * 0.46).rotation.x = Math.PI / 2;
  }
  add(g.intake, darkMat, 0.16, 0.9, 0).rotation.z = Math.PI / 2;
  add(g.rollhoop, carbon, 0.06, 0.98, 0).rotation.y = Math.PI / 2;
  // numéros sur les dérives de l'aileron arrière
  const numMat = new THREE.MeshBasicMaterial({ map: numberTexture(num, '#ffffff'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const s of [-1, 1]) {
    const n = add(g.number, numMat, -2.38, 0.76, s * 0.518);
    n.rotation.y = s > 0 ? 0 : Math.PI;
    n.castShadow = false;
  }

  // aileron avant, en deux moitiés qui peuvent casser séparément
  const wingL = new THREE.Group(), wingR = new THREE.Group();
  body.add(wingL, wingR);
  for (const [grp, s] of [[wingL, -1], [wingR, 1]]) {
    add(g.fwMain, carbon, 2.78, 0.07, s * 0.5, grp).rotation.z = 0.05;
    add(g.fwFlap, accent, 2.9, 0.14, s * 0.51, grp).rotation.z = 0.3;
    add(g.fwFlap, paint, 3.02, 0.2, s * 0.52, grp).rotation.z = 0.55;
    add(g.fwFlap, accent, 3.12, 0.25, s * 0.53, grp).rotation.z = 0.8;
    add(g.fwPlate, paint, 0, 0, s * 0.96, grp);
  }

  // aileron arrière
  for (const s of [-1, 1]) add(g.rwPlate, paint, 0, 0, s * 0.5);
  add(g.rwMain, carbon, -2.68, 0.86, 0).rotation.z = 0.12;
  add(g.rwBeam, carbon, -2.5, 0.42, 0).rotation.z = 0.2;
  add(g.pylon, carbon);
  const flap = add(g.rwFlap, accent, -2.33, 0.98, 0);
  flap.rotation.z = 0.5;
  // feu arrière : clignote en récupération d'énergie
  const lampMat = new THREE.MeshBasicMaterial({ color: 0x330000 });
  add(new THREE.BoxGeometry(0.04, 0.1, 0.16), lampMat, -2.47, 0.46, 0).castShadow = false;

  // halo, casque
  add(g.halo, carbon, 0.5, 0.79, 0);
  const pillar = add(g.pillar, carbon, 0.8, 0.69, 0);
  pillar.rotation.z = -0.25;
  const helmetMat = new THREE.MeshPhysicalMaterial({ color: helmetColor, roughness: 0.25, clearcoat: 1 });
  const helmet = add(g.helmet, helmetMat, 0.3, 0.7, 0);
  add(g.visor, darkMat, 0, 0, 0, helmet);
  add(g.helmetBand, accent, 0, 0.02, 0, helmet);

  // roues : pivot (braquage) → rotation → pneu bombé, jante, liseré du composé
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0xffd12e });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x2b2d33, roughness: 0.35, metalness: 0.8, emissive: 0xff3a00, emissiveIntensity: 0 });
  const wheels = [], pivots = [], tyres = [];
  const mk = (x, z, front) => {
    const r = 0.36, w = front ? 0.31 : 0.4;
    const pivot = new THREE.Group(), spin = new THREE.Group();
    pivot.position.set(x, r, z);
    pivot.add(spin);
    group.add(pivot);
    tyres.push(add(front ? g.tyreF : g.tyreR, tyreMat, 0, 0, 0, spin));
    add(front ? g.rimF : g.rimR, front ? discMat : rimMat, 0, 0, 0, spin);
    // bras de suspension : du châssis vers le moyeu
    for (const [dx, dy] of [[-0.18, 0.06], [0.18, 0.06], [0, -0.08]]) {
      const len = Math.abs(z) - 0.22;
      const arm = add(g.arm, carbon, x + dx * 0.4, r + dy, z / 2 + Math.sign(z) * 0.08);
      arm.scale.y = len;
      arm.rotation.x = Math.PI / 2;
      arm.rotation.z = dx * 0.6 * Math.sign(z);
    }
    wheels.push(spin);
    if (front) pivots.push(pivot);
  };
  mk(CAR.a, -0.84, true);
  mk(CAR.a, 0.84, true);
  mk(-CAR.b, -0.8, false);
  mk(-CAR.b, 0.8, false);

  // tout ce qui ne bouge jamais par rapport à la coque est fusionné ; restent à part
  // le volet de DRS, le casque, le montant du halo (masqués en vue cockpit) et le feu arrière
  const lamp = body.children.find(o => o.material === lampMat);
  const merged = mergeStatic(body, new Set([flap, helmet, pillar, lamp]))
    .concat(mergeStatic(wingL, new Set()), mergeStatic(wingR, new Set()));

  return { group, body, wheels, pivots, tyres, flap, helmet, pillar, stripeMat, discMat, lampMat, numMat, wingL, wingR, paint, accent, helmetMat, merged, compound: null, spin: 0, glow: 0, blink: 0 };
}

// Met le modèle dans l'état de la voiture (position, braquage, roues, DRS, pneus, dégâts, freins)
// extra : { dmg, braking, harvest } pour la voiture du joueur
export function poseCar(m, car, dt, ax = 0, ay = 0, extra = null) {
  m.group.position.set(car.x, car.y || 0, car.z);
  m.group.rotation.y = -car.psi;
  m.group.rotation.z = car.pitch || 0;
  m.spin -= car.v * dt / 0.36;
  for (const w of m.wheels) w.rotation.z = m.spin;
  for (const p of m.pivots) p.rotation.y = -car.steer;
  const open = car.drs ? 0.03 : 0.5;
  m.flap.rotation.z += (open - m.flap.rotation.z) * Math.min(1, dt * 14);
  m.body.rotation.z = Math.max(-0.02, Math.min(0.02, ax * 0.0006));
  m.body.rotation.x = Math.max(-0.025, Math.min(0.025, -ay * 0.0007));
  if (m.compound !== car.compound) {
    m.compound = car.compound;
    for (const t of m.tyres) t.material = TYRES[car.compound];
  }
  // disques avant qui rougissent au freinage appuyé, puis refroidissent
  const hot = car.braking && car.v > 40 ? 1 : 0;
  m.glow += ((hot ? 1 : 0) - m.glow) * Math.min(1, dt * (hot ? 1.5 : 0.6));
  m.discMat.emissiveIntensity = m.glow * 1.6;
  m.blink = (m.blink + dt) % 0.5;
  const lamp = extra?.harvest && m.blink < 0.25;
  m.lampMat.color.set(lamp ? 0xff2020 : 0x330000);
  if (extra?.dmg) {
    const d = extra.dmg;
    m.wingL.visible = d.fw < 0.8;
    m.wingR.visible = d.fw < 0.35;
    m.wingL.rotation.x = d.fw > 0.2 ? -0.12 : 0;
    m.flap.visible = d.rw < 0.6;
  }
}

// Les géométries sont partagées : seuls les matériaux propres à la voiture sont libérés
export function disposeCar(m) {
  for (const mat of [m.paint, m.accent, m.helmetMat, m.stripeMat, m.discMat, m.lampMat]) mat.dispose();
  m.numMat.map.dispose(); m.numMat.dispose();
  for (const g of m.merged) g.dispose();
}
