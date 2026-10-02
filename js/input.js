// Clavier, manette et écran tactile. Les touches de conduite sont lues par position
// physique (event.code), donc ZQSD sur un clavier AZERTY et WASD sur un QWERTY.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createInput() {
  const down = new Set();
  const pulses = new Set();
  let padPrev = [];

  const LETTERS = { c: 'cam', r: 'reset', p: 'pause', m: 'mute', t: 'tc', b: 'abs', g: 'auto', x: 'box', v: 'mirror' };
  const CODES = {
    Space: 'drs', ShiftLeft: 'up', ShiftRight: 'up', ControlLeft: 'down', ControlRight: 'down',
    Digit1: 'S', Digit2: 'M', Digit3: 'H', Escape: 'pause',
  };
  const DRIVE = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyF'];

  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    if (DRIVE.includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    down.add(e.code);
    if (CODES[e.code]) pulses.add(CODES[e.code]);
    else if (LETTERS[e.key.toLowerCase()] && !DRIVE.includes(e.code)) pulses.add(LETTERS[e.key.toLowerCase()]);
  });
  window.addEventListener('keyup', e => down.delete(e.code));
  window.addEventListener('blur', () => down.clear());
  const any = (...codes) => codes.some(c => down.has(c));

  // --- pas de zoom : iOS ignore « user-scalable=no » et prend deux pouces (volant + pédale) pour un pincement
  const noZoom = e => e.preventDefault();
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, noZoom, { passive: false });
  document.addEventListener('touchmove', e => { if (e.touches.length > 1 || (e.scale && e.scale !== 1)) e.preventDefault(); }, { passive: false });
  document.addEventListener('dblclick', noZoom, { passive: false });
  let lastTap = 0; // double tape rapide = zoom sur iOS
  document.addEventListener('touchend', e => { const t = e.timeStamp; if (t - lastTap < 320 && !e.target.closest('input, select, textarea')) e.preventDefault(); lastTap = t; }, { passive: false });

  // --- tactile
  const touch = { steer: 0, gas: false, brake: false, boost: false, active: false, mode: 'glisser', tilt: null, tilt0: 0 };
  const root = document.getElementById('touch');
  const zone = document.getElementById('tSteer'), knob = document.getElementById('tKnob');
  const fingers = new Map(); // pointerId → rôle
  const hold = (el, role) => {
    el.addEventListener('pointerdown', e => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, role);
      touch[role] = true; el.classList.add('on');
      touch.active = true;
    });
    const up = e => { if (fingers.get(e.pointerId) === role) { fingers.delete(e.pointerId); touch[role] = false; el.classList.remove('on'); } };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  hold(document.getElementById('tGas'), 'gas');
  hold(document.getElementById('tBrake'), 'brake');
  hold(document.getElementById('tBoost'), 'boost');
  for (const b of root.querySelectorAll('[data-pulse]')) {
    b.addEventListener('pointerdown', e => { e.preventDefault(); pulses.add(b.dataset.pulse); touch.active = true; });
  }
  // volant : on pose le doigt n'importe où à gauche, puis on glisse horizontalement
  let steerId = null, x0 = 0;
  zone.addEventListener('pointerdown', e => {
    e.preventDefault();
    zone.setPointerCapture(e.pointerId);
    steerId = e.pointerId; x0 = e.clientX;
    root.classList.add('steering');
    knob.style.left = `${e.clientX}px`; knob.style.top = `${e.clientY}px`; knob.hidden = false;
    touch.active = true;
  });
  zone.addEventListener('pointermove', e => {
    if (e.pointerId !== steerId) return;
    const range = Math.min(90, window.innerWidth * 0.12);
    touch.steer = clamp((e.clientX - x0) / range, -1, 1);
    knob.style.setProperty('--dx', `${touch.steer * range}px`);
  });
  const release = e => { if (e.pointerId === steerId) { steerId = null; touch.steer = 0; knob.hidden = true; knob.style.setProperty('--dx', '0px'); root.classList.remove('steering'); } };
  zone.addEventListener('pointerup', release); zone.addEventListener('pointercancel', release);

  // inclinaison du téléphone (si le navigateur la fournit)
  window.addEventListener('deviceorientation', e => {
    if (e.beta == null) return;
    const a = (screen.orientation?.angle ?? window.orientation ?? 0) | 0;
    touch.tilt = a === 90 ? e.beta : a === -90 || a === 270 ? -e.beta : e.gamma;
  });

  return {
    touch,
    // Affiche les commandes tactiles et choisit la façon de tourner
    setTouch(on, mode) {
      root.hidden = !on;
      touch.mode = mode;
      root.classList.toggle('tilt', mode === 'inclinaison');
    },
    // À appeler depuis un geste : iOS demande l'autorisation de lire l'inclinaison
    async askTilt() {
      try { if (typeof DeviceOrientationEvent?.requestPermission === 'function') await DeviceOrientationEvent.requestPermission(); } catch { /* refusé */ }
    },
    recenter() { touch.tilt0 = touch.tilt ?? 0; },
    hasTilt: () => touch.tilt != null,

    // Renvoie l'état des commandes ; les impulsions sont consommées à la lecture
    read() {
      const inp = {
        steer: (any('ArrowRight', 'KeyD') ? 1 : 0) - (any('ArrowLeft', 'KeyA') ? 1 : 0),
        throttle: any('ArrowUp', 'KeyW') ? 1 : 0,
        brake: any('ArrowDown', 'KeyS') ? 1 : 0,
        boost: any('KeyF'),
        analog: false,
      };
      if (!root.hidden && touch.active) {
        let st = touch.steer;
        if (touch.mode === 'inclinaison' && touch.tilt != null) st = clamp((touch.tilt - touch.tilt0) / 28, -1, 1);
        if (st || touch.gas || touch.brake) {
          inp.steer = Math.sign(st) * Math.abs(st) ** 1.4;
          inp.throttle = touch.gas ? 1 : 0;
          inp.brake = touch.brake ? 1 : 0;
          inp.analog = true;
        }
        inp.boost = inp.boost || touch.boost;
      }
      const pad = [...(navigator.getGamepads?.() || [])].find(p => p && p.connected && p.mapping === 'standard');
      if (pad) {
        const ax = pad.axes[0], b = k => pad.buttons[k]?.value || 0;
        const st = Math.abs(ax) > 0.08 ? Math.sign(ax) * (Math.abs(ax) - 0.08) / 0.92 : 0;
        if (st || b(7) > 0.02 || b(6) > 0.02) {
          inp.steer = Math.sign(st) * Math.abs(st) ** 1.6;
          inp.throttle = b(7); inp.brake = b(6); inp.analog = true;
        }
        inp.boost = inp.boost || b(2) > 0.5;
        const map = { 0: 'drs', 5: 'up', 4: 'down', 3: 'cam', 9: 'pause', 1: 'reset', 8: 'box' };
        for (const k in map) {
          const on = b(k) > 0.5;
          if (on && !padPrev[k]) pulses.add(map[k]);
          padPrev[k] = on;
        }
      }
      for (const p of pulses) inp[p] = true;
      inp.tyre = inp.S ? 'S' : inp.M ? 'M' : inp.H ? 'H' : null;
      pulses.clear();
      return inp;
    },
  };
}
