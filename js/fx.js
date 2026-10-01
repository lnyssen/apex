// Particules : étincelles, fumée des pneus, poussière et gravillons.

import * as THREE from 'three';

const MAX = 900;

export function createFx(scene) {
  const pos = new Float32Array(MAX * 3), col = new Float32Array(MAX * 3), size = new Float32Array(MAX), alpha = new Float32Array(MAX);
  const vel = new Float32Array(MAX * 3), life = new Float32Array(MAX), total = new Float32Array(MAX), kind = new Uint8Array(MAX), floor = new Float32Array(MAX);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { scale: { value: 600 } },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float size; attribute float alpha; attribute vec3 color;
      varying vec3 vColor; varying float vAlpha;
      uniform float scale;
      void main() {
        vColor = color; vAlpha = alpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * scale / max(0.5, -mv.z);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      varying vec3 vColor; varying float vAlpha;
      void main() {
        #include <logdepthbuf_fragment>
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.5, 0.15, d));
      }`,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);
  let next = 0;

  function emit(k, x, y, z, vx, vy, vz, t, s, r, g, b) {
    const i = next; next = (next + 1) % MAX;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
    life[i] = total[i] = t; size[i] = s; kind[i] = k; floor[i] = y - 0.3;
  }
  const R = () => Math.random() - 0.5;

  return {
    // gerbe d'étincelles au point de contact
    sparks(x, y, z, force, vx = 0, vz = 0) {
      const n = Math.min(40, 6 + force * 2);
      for (let k = 0; k < n; k++) {
        emit(0, x, y + 0.25, z, vx * 0.6 + R() * 12, 1 + Math.random() * 4, vz * 0.6 + R() * 12, 0.25 + Math.random() * 0.35, 0.06, 1, 0.75 + Math.random() * 0.25, 0.3);
      }
    },
    // éclats de carbone projetés quand un aileron casse
    debris(x, y, z, vx, vz, n) {
      for (let k = 0; k < n; k++) {
        const g = 0.08 + Math.random() * 0.1;
        emit(0, x + R(), y + 0.3, z + R(), vx * 0.7 + R() * 10, 2 + Math.random() * 5, vz * 0.7 + R() * 10, 1.2 + Math.random(), 0.18 + Math.random() * 0.2, g, g, g + 0.02);
      }
    },
    // fumée de pneu (blocage, patinage, glisse)
    smoke(x, y, z, vx, vz, amount) {
      if (Math.random() > amount) return;
      const g = 0.75 + Math.random() * 0.15;
      emit(1, x + R() * 0.5, y + 0.3, z + R() * 0.5, vx * 0.35 + R(), 0.6 + Math.random() * 0.6, vz * 0.35 + R(), 1.2 + Math.random() * 0.8, 0.9, g, g, g);
    },
    // poussière et gravillons hors piste
    dust(x, y, z, vx, vz, gravel) {
      const c = gravel ? [0.78, 0.7, 0.54] : [0.45, 0.38, 0.26];
      emit(1, x + R(), y + 0.2, z + R(), vx * 0.25 + R() * 2, 0.8 + Math.random(), vz * 0.25 + R() * 2, 0.9 + Math.random() * 0.6, 1.1, ...c);
      if (gravel) emit(0, x, y + 0.2, z, vx * 0.4 + R() * 5, 1 + Math.random() * 3, vz * 0.4 + R() * 5, 0.5, 0.08, 0.6, 0.55, 0.45);
    },
    update(dt, pixelScale) {
      mat.uniforms.scale.value = pixelScale;
      for (let i = 0; i < MAX; i++) {
        if (life[i] <= 0) { alpha[i] = 0; continue; }
        life[i] -= dt;
        const f = Math.max(0, life[i] / total[i]);
        const j = i * 3;
        if (kind[i] === 0) { // étincelle : lourde, rapide, brillante
          vel[j + 1] -= 9.8 * dt;
          alpha[i] = f;
        } else {             // fumée : monte, ralentit et s'étale
          vel[j] *= 1 - dt * 1.5; vel[j + 2] *= 1 - dt * 1.5; vel[j + 1] *= 1 - dt * 0.8;
          size[i] += dt * 2.2;
          alpha[i] = f * 0.4;
        }
        pos[j] += vel[j] * dt; pos[j + 1] = Math.max(floor[i], pos[j + 1] + vel[j + 1] * dt); pos[j + 2] += vel[j + 2] * dt;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.alpha.needsUpdate = true;
      geo.attributes.size.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    },
    clear() { life.fill(0); alpha.fill(0); },
  };
}
