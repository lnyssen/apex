// Moteur : Renault F1 V8 de 2009 (« BCR F1 Car 19 », LG, freesound.org, CC BY 4.0) mis en boucle
// dans sounds/moteur.wav ; le reste est synthétisé. Sons synthétisés : V6 turbo, turbo, pétarades, adversaires, pneus, vent, vibreurs, chocs,
// bips des feux, pistolets des stands. Aucun fichier audio.

export function createAudio() {
  let ctx = null, master, noiseBuf;
  let eng, others = [], squeal, squealF, wind, rumble, turbo, turboG, mguk, mgukG;
  let muted = false, lastThr = 0;

  const noise = () => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true; src.start();
    return src;
  };

  // Moteur : le processeur audio génère le cycle complet du V6 (deux tours de vilebrequin, six
  // explosions inégales). Le fondamental est donc grave (demi-régime), les explosions donnent le
  // grain, et un filtre passe-bas assez fermé enlève l'aigu agressif sur les haut-parleurs de téléphone.
  const WORKLET = `class Engine extends AudioWorkletProcessor {
    static get parameterDescriptors() { return [{ name: 'freq', defaultValue: 50 }, { name: 'load', defaultValue: 0 }]; }
    constructor() { super(); this.ph = 0; this.k = 0; this.amp = [1, 1, 1, 1, 1, 1]; this.lp = 0; this.lp2 = 0; }
    process(_, outputs, params) {
      const out = outputs[0][0], fA = params.freq, lA = params.load, TAU = 6.283185307;
      for (let i = 0; i < out.length; i++) {
        const f = fA.length > 1 ? fA[i] : fA[0], load = lA.length > 1 ? lA[i] : lA[0];
        this.ph += f / sampleRate; // phase du cycle complet (2 tours)
        if (this.ph >= 1) {
          this.ph -= 1;
          for (let c = 0; c < 6; c++) this.amp[c] = (c % 2 ? 0.78 : 1) * (1 + (Math.random() - 0.5) * 0.18);
        }
        const q = this.ph * 6, c = q | 0, p = q - c; // explosion en cours et sa phase
        const env = Math.exp(-p * (4 + 4 * (1 - load)));
        // impulsion de pression arrondie (pas de dent de scie) + grondement au rythme du cycle
        let s = env * Math.sin(Math.PI * Math.min(1, p * 3)) * this.amp[c]
              + 0.22 * Math.sin(TAU * this.ph) + 0.15 * Math.sin(TAU * this.ph * 3 + 0.6)
              + (Math.random() * 2 - 1) * env * 0.05 * load;
        s = Math.tanh(s * (0.9 + load * 0.5));
        // double lissage interne : coupe ce qui reste de trop brillant
        const a = 1 - Math.exp(-TAU * Math.min(2000, 300 + f * 16) / sampleRate);
        this.lp += (s - this.lp) * a; this.lp2 += (this.lp - this.lp2) * a;
        out[i] = this.lp2 * 0.9;
      }
      return true;
    }
  }
  registerProcessor('apex-engine', Engine);`;
  let workletReady = null;
  let engineBuf = null;
  // Boucle de 4,2 s (tools/make-loop.mjs) stabilisée à 650 Hz. Lue comme un V6 2026 (allumage = tr/min / 20) :
  // 650 Hz ↔ 13 000 tr/min, un peu plus grave que le V8 d'origine
  const SAMPLE_RPM = 13000;

  function engineVoice(gainMax) {
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 35;
    // résonance d'échappement fixe : donne du corps dans le bas-médium
    const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 180; body.Q.value = 0.9; body.gain.value = 5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5;
    const out = ctx.createGain(); out.gain.value = 0;
    hp.connect(body); body.connect(lp); lp.connect(out);
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) { out.connect(pan); pan.connect(master); } else out.connect(master);
    let node = null, osc = null, smp = null;
    Promise.all([workletReady, engineBuf]).then(([ok, buf]) => {
      if (buf) { // son enregistré, lu en boucle à une vitesse qui suit le régime
        smp = ctx.createBufferSource(); smp.buffer = buf; smp.loop = true;
        smp.playbackRate.value = 0.6; smp.connect(hp); smp.start(0, Math.random() * buf.duration);
      } else if (ok) { node = new AudioWorkletNode(ctx, 'apex-engine'); node.connect(hp); }
      else { osc = ctx.createOscillator(); osc.type = 'triangle'; osc.connect(hp); osc.start(); } // navigateur sans AudioWorklet
    });
    return {
      out, pan, gainMax,
      set(rpm, load, t, g) {
        const f = rpm / 120; // cycle complet : un allumage de chaque cylindre
        if (node) { node.parameters.get('freq').setTargetAtTime(f, t, 0.025); node.parameters.get('load').setTargetAtTime(load, t, 0.05); }
        if (osc) osc.frequency.setTargetAtTime(f * 3, t, 0.025);
        if (smp) {
          smp.playbackRate.setTargetAtTime(Math.max(0.45, rpm / SAMPLE_RPM), t, 0.03);
          // pied levé : plus étouffé ; pleins gaz : son ouvert
          lp.frequency.setTargetAtTime(1500 + load * 5500, t, 0.06);
        } else lp.frequency.setTargetAtTime(Math.min(1800, 350 + f * 10 + load * 400), t, 0.05);
        out.gain.setTargetAtTime(g, t, 0.05);
      },
    };
  }

  function burst(len, freq, vol, type = 'bandpass', q = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    n.connect(f); f.connect(g); g.connect(master);
    n.stop(t + len + 0.05);
  }

  return {
    // À appeler depuis un geste : les navigateurs exigent une interaction pour démarrer le son
    start() {
      if (ctx) { ctx.resume(); return; }
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.45;
      const comp = ctx.createDynamicsCompressor();
      const soft = ctx.createBiquadFilter(); soft.type = 'highshelf'; soft.frequency.value = 2500; soft.gain.value = -6;
      master.connect(soft); soft.connect(comp); comp.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

      workletReady = ctx.audioWorklet
        ? ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))).then(() => true, () => false)
        : Promise.resolve(false);
      engineBuf = fetch(new URL('../sounds/moteur.wav', import.meta.url))
        .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
        .then(b => new Promise((ok, ko) => ctx.decodeAudioData(b, ok, ko)))
        .catch(() => null); // sans le fichier : moteur synthétisé
      eng = engineVoice(0.3);
      others = [engineVoice(0.12), engineVoice(0.12)];

      turbo = ctx.createOscillator(); turbo.type = 'sine';
      turboG = ctx.createGain(); turboG.gain.value = 0;
      turbo.connect(turboG); turboG.connect(master); turbo.start();
      // moteur électrique (MGU-K) des F1 2026 : gémissement qui suit la vitesse, fort en recharge au freinage
      mguk = ctx.createOscillator(); mguk.type = 'triangle';
      mgukG = ctx.createGain(); mgukG.gain.value = 0;
      mguk.connect(mgukG); mgukG.connect(master); mguk.start();

      const n = noise();
      squealF = ctx.createBiquadFilter(); squealF.type = 'bandpass'; squealF.frequency.value = 800; squealF.Q.value = 3;
      squeal = ctx.createGain(); squeal.gain.value = 0;
      n.connect(squealF); squealF.connect(squeal); squeal.connect(master);
      const wf = ctx.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 600;
      wind = ctx.createGain(); wind.gain.value = 0;
      n.connect(wf); wf.connect(wind); wind.connect(master);
      const rf = ctx.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 160;
      rumble = ctx.createGain(); rumble.gain.value = 0;
      n.connect(rf); rf.connect(rumble); rumble.connect(master);
    },

    // s : { rpm, throttle, speed, slip, rough (0..1), shift (coupure en cours), active }
    // opp : jusqu'à deux voitures proches { rpm, dist (m), side (-1..1), closing (m/s) }
    update(s, opp = []) {
      if (!ctx) return;
      const t = ctx.currentTime;
      const on = s.active ? 1 : 0;
      // coupure d'allumage au passage de rapport
      const shifting = s.shift > 0;
      eng.set(s.rpm, s.throttle, t, on * (shifting ? 0.04 : 0.08 + s.throttle * 0.22));
      // pétarades au lever de pied à haut régime
      if (on && lastThr > 0.8 && s.throttle < 0.2 && s.rpm > 9500) for (let k = 0; k < 2; k++) setTimeout(() => burst(0.04, 220 + Math.random() * 200, 0.1, 'lowpass'), k * 80 + Math.random() * 60);
      lastThr = s.throttle;
      turbo.frequency.setTargetAtTime(900 + s.rpm * 0.08, t, 0.1);
      turboG.gain.setTargetAtTime(on * s.throttle * Math.min(1, s.rpm / 11000) * 0.005, t, 0.15);
      mguk.frequency.setTargetAtTime(300 + s.speed * 13, t, 0.05);
      mgukG.gain.setTargetAtTime(on * Math.min(1, s.speed / 30) * (s.harvest ? 0.035 : 0.008 + s.throttle * 0.012 + (s.boost ? 0.015 : 0)), t, 0.08);
      const sl = on * Math.max(0, Math.min(1, (s.slip - 1.05) * 1.5));
      squeal.gain.setTargetAtTime(sl * 0.05, t, 0.08);
      squealF.frequency.setTargetAtTime(750 + sl * 350, t, 0.05);
      wind.gain.setTargetAtTime(on * Math.min(0.1, (s.speed / 95) ** 2 * 0.09), t, 0.1);
      rumble.gain.setTargetAtTime(on * s.rough * Math.min(1, s.speed / 25) * 0.35, t, 0.04);
      // adversaires : effet Doppler et volume selon la distance
      others.forEach((v, k) => {
        const o = opp[k];
        if (!o || !on) { v.out.gain.setTargetAtTime(0, t, 0.1); return; }
        const dop = 343 / Math.max(250, 343 - o.closing);
        v.set(o.rpm * dop, 0.9, t, v.gainMax * Math.min(1, 12 / Math.max(6, o.dist)));
        v.pan?.pan.setTargetAtTime(Math.max(-1, Math.min(1, o.side)), t, 0.05);
      });
    },

    hit(force) { burst(0.3, 300, Math.min(0.6, 0.1 + force * 0.03), 'lowpass'); },
    // bip des feux de départ
    beep(freq = 880, len = 0.12) {
      if (!ctx) return;
      const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.08, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
      o.connect(g); g.connect(master); o.start(t); o.stop(t + len + 0.02);
    },
    // pistolets pneumatiques pendant l'arrêt au stand
    pitGuns() { for (let k = 0; k < 8; k++) setTimeout(() => burst(0.18, 1800 + Math.random() * 900, 0.18, 'bandpass', 3), k * 110 + Math.random() * 80); },

    isMuted: () => muted,
    setMuted(m) {
      muted = !!m;
      if (master) master.gain.setTargetAtTime(muted ? 0 : 0.45, ctx.currentTime, 0.02);
      return muted;
    },
    toggleMute() { return this.setMuted(!muted); },
    suspend() { ctx?.suspend(); },
    resume() { ctx?.resume(); },
  };
}
