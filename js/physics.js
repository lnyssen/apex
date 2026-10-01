// Dynamique de la voiture du joueur : modèle bicyclette, pneus Pacejka simplifiés,
// cercle d'adhérence, appui aérodynamique, transfert de charge, température et usure
// des pneus, dégâts, batterie ERS. Maths pures.

import { CAR, G, RHO, COMPOUNDS, WEAR_BASE, AERO_EFF, gripWear } from './config.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const PEAK = Math.tan(Math.PI / (2 * CAR.C)) / CAR.B; // angle de dérive au pic d'adhérence

export const TYRE_T0 = 80; // température en sortie de couvertures chauffantes (°C)

export function createCar() {
  return {
    x: 0, z: 0, psi: 0,        // position et cap
    vx: 0, vy: 0, r: 0,        // vitesses dans le repère voiture, lacet
    steer: 0, throttle: 0, brake: 0,
    gear: 1, rpm: 4000, reverse: false, revTimer: 0, shiftT: 0,
    axf: 0, ayf: 0,            // accélérations filtrées (transfert de charge, affichage)
    fuel: 10, compound: 'M',
    wear: [0, 0, 0, 0],        // AVG, AVD, ARG, ARD
    temp: [TYRE_T0, TYRE_T0, TYRE_T0, TYRE_T0],
    dmg: { fw: 0, rw: 0, susp: 0, punct: -1, engine: 0 }, // ailerons, suspension (signée), roue crevée, moteur
    ers: 1, boost: false,      // batterie 0..1, surpuissance active
    drs: false,
    auto: true, tc: true, abs: true,
    slip: 0, af: 0, ar: 0, lock: false, spin: false, speed: 0,
  };
}

// Adhérence selon la température de la gomme : fenêtre idéale 95–108 °C
export function gripTemp(t) {
  if (t < 95) { const c = Math.min(1.6, (95 - t) / 45); return 1 - 0.13 * c * c; }
  if (t > 108) { const h = (t - 108) / 30; return Math.max(0.6, 1 - 0.16 * h * h); }
  return 1;
}

export function lateralCap(v, mu, mass) {
  return mu * (G + 0.5 * RHO * CAR.clA * AERO_EFF * v * v / mass);
}

// Limite de braquage utile à cette vitesse (au-delà, le pneu avant sature)
export function steerLimit(v, mu, mass) {
  return Math.min(CAR.maxSteer, CAR.L * lateralCap(v, mu, mass) / Math.max(v * v, 1) + CAR.steerMargin);
}

function powerCurve(rpm) {
  if (rpm > CAR.rpmMax) return 0;
  if (rpm > 11800) return 1 - 0.15 * (rpm - 11800) / 200;
  if (rpm > 10500) return 1;
  if (rpm > 5000) return 0.45 + 0.55 * (rpm - 5000) / 5500;
  return 0.45;
}

// inp : { steer -1..1, throttle 0..1, brake 0..1, analog, boost }
// env : { grip, drag (résistance du sol, en g), tow 0..1, limit (vitesse maxi ou 0),
//         slope (pente dans l'axe de la voiture), kv (courbure verticale : > 0 dans un creux), air (densité relative) }
export function stepCar(c, inp, dt, env) {
  const P = CAR, m = P.mass + c.fuel, D = c.dmg;
  const v = Math.hypot(c.vx, c.vy);
  const mu0 = COMPOUNDS[c.compound].mu;

  // --- commandes lissées
  const lim = steerLimit(v, mu0, m);
  const target = clamp(inp.steer, -1, 1) * lim;
  const away = Math.abs(target) > Math.abs(c.steer) && target * c.steer >= 0;
  const rate = inp.analog ? lim / 0.07 : lim / (away ? 0.22 : 0.12);
  c.steer += clamp(target - c.steer, -rate * dt, rate * dt);
  // suspension tordue ou pneu crevé : la voiture tire d'un côté
  const pull = D.susp * 0.035 + (D.punct === 0 ? -0.02 : D.punct === 1 ? 0.02 : 0);
  const steer = c.steer + pull * Math.min(1, v / 20);

  // marche arrière : frein maintenu à l'arrêt
  if (!c.reverse) {
    if (c.vx < 0.5 && inp.brake > 0.5 && inp.throttle < 0.1) {
      c.revTimer += dt;
      if (c.revTimer > 0.35) c.reverse = true;
    } else c.revTimer = 0;
  } else if (inp.throttle > 0.1) { c.reverse = false; c.revTimer = 0; }

  let thrIn = c.reverse ? 0 : inp.throttle;
  let brkIn = c.reverse ? 0 : inp.brake;
  if (env.limit > 0) { // limiteur des stands
    if (c.vx > env.limit + 0.5) { thrIn = 0; brkIn = Math.max(brkIn, clamp((c.vx - env.limit) * 0.25, 0.15, 1)); }
    else thrIn = Math.min(thrIn, clamp((env.limit - c.vx) * 0.6, 0, 1));
  }
  const kr = inp.analog ? 25 : 1;
  // sans antipatinage, l'accélérateur au clavier monte plus doucement pour pouvoir le doser
  const up = inp.analog ? 150 : c.tc ? 6 : 2.2;
  c.throttle += clamp(thrIn - c.throttle, -10 * kr * dt, up * dt);
  c.brake += clamp(brkIn - c.brake, -12 * kr * dt, 8 * kr * dt);
  if (c.brake > 0.05) c.drs = false;

  // --- boîte et moteur
  let rpm = c.vx / P.gearV[c.gear - 1] * P.rpmMax;
  if (c.auto && !c.reverse) {
    const g0 = c.gear;
    if (rpm > P.rpmShift && c.gear < 8) c.gear++;
    else if (c.gear > 1 && c.vx / P.gearV[c.gear - 2] * P.rpmMax < P.rpmDown) c.gear--;
    if (c.gear !== g0) c.shiftT = 0.045; // coupure de couple pendant le passage
    rpm = c.vx / P.gearV[c.gear - 1] * P.rpmMax;
  }
  c.shiftT = Math.max(0, c.shiftT - dt);

  // batterie : surpuissance à la demande, recharge au freinage
  c.boost = !!inp.boost && c.ers > 0.01 && c.throttle > 0.9 && !c.reverse;
  if (c.boost) c.ers = Math.max(0, c.ers - dt / 12);
  else c.ers = Math.min(1, c.ers + dt * (0.008 + (c.vx > 20 ? 0.075 * c.brake : 0)));

  let drive = 0;
  if (c.reverse) {
    rpm = 4000 + Math.abs(c.vx) * 500;
    if (c.vx > -9) drive = -inp.brake * 7000;
  } else {
    const slipRpm = c.gear === 1 ? 4500 + c.throttle * 4500 : 0; // patinage de l'embrayage
    const eff = Math.max(rpm, slipRpm);
    const power = (P.power + (c.boost ? P.boost : 0)) * (D.engine >= 1 ? 0 : 1 - 0.45 * D.engine);
    if (c.fuel > 0 && c.shiftT <= 0) drive = c.throttle * power * powerCurve(eff) / Math.max(c.vx, 10);
    if (c.throttle < 0.05) drive -= 2500 * eff / P.rpmMax * (c.vx > 1 ? 1 : 0); // frein moteur
    rpm = eff;
  }
  c.rpm += (clamp(rpm, 3500, P.rpmMax + 150) - c.rpm) * Math.min(1, dt * 25);

  // --- aérodynamique (les dégâts d'aileron font perdre de l'appui)
  const sgn = c.vx > 0.05 ? 1 : c.vx < -0.05 ? -1 : 0;
  const q = 0.5 * RHO * (env.air || 1) * c.vx * c.vx;
  const tow = env.tow || 0;
  const flat = D.punct >= 0 ? 0.18 : 0;
  const drag = q * (c.drs ? P.cdADrs : P.cdA) * (1 - 0.3 * tow) * (1 - 0.1 * D.rw)
    + P.roll * m * G + ((env.drag || 0) + flat) * m * G * Math.min(1, v / 6);
  const down = q * (c.drs ? P.clADrs : P.clA) * (1 - 0.1 * tow);
  const downF = down * P.aeroF * (1 - 0.7 * D.fw);
  const downR = down * (1 - P.aeroF) * (1 - 0.5 * D.rw);

  // --- charges et adhérence par essieu
  // compression dans un creux (Raidillon), allègement sur une bosse
  const load = clamp(1 + c.vx * c.vx * (env.kv || 0) / G, 0.25, 2.5);
  const W = m * G * load;
  const Fzf = Math.max(300, W * P.b / P.L + downF - m * c.axf * P.h / P.L);
  const Fzr = Math.max(300, W * P.a / P.L + downR + m * c.axf * P.h / P.L);
  const tF = (c.temp[0] + c.temp[1]) / 2, tR = (c.temp[2] + c.temp[3]) / 2;
  const gF = gripWear((c.wear[0] + c.wear[1]) / 2) * gripTemp(tF) * (1 - 0.12 * Math.abs(D.susp)) * (D.punct === 0 || D.punct === 1 ? 0.5 : 1);
  const gR = gripWear((c.wear[2] + c.wear[3]) / 2) * gripTemp(tR) * (D.punct >= 2 ? 0.5 : 1);
  const capF = mu0 * gF * env.grip * Fzf;
  const capR = mu0 * P.muR * gR * env.grip * Fzr;

  // --- forces latérales brutes
  const vxs = Math.max(Math.abs(c.vx), 4);
  const af = steer - Math.atan2(c.vy + P.a * c.r, vxs);
  const ar = -Math.atan2(c.vy - P.b * c.r, vxs);
  let FyF = capF * Math.sin(P.C * Math.atan(P.B * af));
  let FyR = capR * Math.sin(P.C * Math.atan(P.B * ar));

  // --- forces longitudinales et cercle d'adhérence
  const brk = c.brake * P.brakeMax;
  let bF = brk * P.brakeBias, bR = brk * (1 - P.brakeBias);
  c.lock = false; c.spin = false;
  if (bF > 0) {
    if (c.abs) bF = Math.min(bF, 0.93 * capF);
    else if (bF >= capF) { bF = 0.8 * capF; c.lock = true; }
    FyF *= c.lock ? 0.2 : Math.sqrt(1 - (bF / capF) ** 2);
  }
  if (c.abs) bR = Math.min(bR, 0.6 * capR);
  if (c.tc && drive > 0) {
    const avail = Math.sqrt(Math.max(0, capR * capR - FyR * FyR));
    drive = Math.min(drive, Math.max(0.97 * avail, 0.1 * capR));
  }
  let FxR = drive - sgn * bR;
  if (Math.abs(FxR) >= capR) {
    // patinage ou blocage : l'arrière perd de l'adhérence latérale progressivement, selon l'excès
    if (drive > bR) c.spin = true; else c.lock = true;
    const excess = Math.abs(FxR) / capR - 1;
    FxR = Math.sign(FxR) * 0.9 * capR;
    FyR *= Math.max(0.3, 0.6 - 0.25 * excess);
  } else if (!(c.tc && drive > 0)) FyR *= Math.sqrt(1 - (FxR / capR) ** 2);
  const FxF = -sgn * bF;

  // --- équations du mouvement
  const cs = Math.cos(steer), sn = Math.sin(steer);
  const Fx = FxR + FxF * cs - FyF * sn - sgn * drag;
  const Fy = FyF * cs + FxF * sn + FyR;
  const Mz = P.a * (FyF * cs + FxF * sn) - P.b * FyR;
  const ax = Fx / m - G * (env.slope || 0);
  c.axf += (ax - c.axf) * Math.min(1, dt * 12);
  c.ayf += (Fy / m - c.ayf) * Math.min(1, dt * 12);
  let vx = c.vx + (ax + c.vy * c.r) * dt;
  let vy = c.vy + (Fy / m - c.vx * c.r) * dt;
  let r = c.r + Mz / P.Iz * dt;

  // arrêt net : ni le frein ni la traînée ne font repartir la voiture dans l'autre sens
  const pushed = c.reverse ? inp.brake > 0.05 : c.throttle > 0.02;
  if (!pushed && c.vx !== 0 && vx * c.vx <= 0) vx = 0;
  if (!pushed && c.vx === 0) vx = 0;

  // à basse vitesse, fondu vers un modèle cinématique (stable à l'arrêt)
  const kk = clamp((vx - 2) / 5, 0, 1), k = kk * kk * (3 - 2 * kk);
  if (k < 1) {
    const rk = vx * Math.tan(steer) / P.L;
    r = rk + (r - rk) * k;
    vy = rk * P.b + (vy - rk * P.b) * k;
  }
  c.vx = vx; c.vy = vy; c.r = r;
  c.psi += r * dt;
  const cp = Math.cos(c.psi), sp = Math.sin(c.psi);
  c.x += (cp * vx - sp * vy) * dt;
  c.z += (sp * vx + cp * vy) * dt;
  c.speed = Math.hypot(vx, vy);

  // --- usure, température, carburant
  const dist = Math.abs(vx) * dt;
  const base = WEAR_BASE * COMPOUNDS[c.compound].usure * dist;
  const uF = Math.min(1.2, Math.hypot(FxF, FyF) / capF), uR = Math.min(1.2, Math.hypot(FxR, FyR) / capR);
  const slF = Math.max(0, Math.abs(af) - PEAK) * 8, slR = Math.max(0, Math.abs(ar) - PEAK) * 8;
  const lockF = c.lock ? 1 : 0, badR = c.spin || c.lock ? 1 : 0;
  const hotF = 1 + Math.max(0, tF - 110) / 30, hotR = 1 + Math.max(0, tR - 110) / 30;
  const wF = base * (0.35 + 1.6 * uF * uF + slF + lockF * 8) * hotF;
  const wR = base * (0.35 + 1.6 * uR * uR + slR + badR * 8) * hotR;
  const out = clamp(c.ayf / 25, -0.35, 0.35); // virage à droite → les pneus gauches travaillent plus
  c.wear[0] = Math.min(1, c.wear[0] + wF * (1 + out));
  c.wear[1] = Math.min(1, c.wear[1] + wF * (1 - out));
  c.wear[2] = Math.min(1, c.wear[2] + wR * (1 + out));
  c.wear[3] = Math.min(1, c.wear[3] + wR * (1 - out));
  // la gomme chauffe quand elle travaille ou glisse, refroidit avec le vent
  const sp2 = Math.abs(vx);
  const heatF = (uF * uF * 0.04 + slF * 0.1) * sp2 + lockF * 12;
  const heatR = (uR * uR * 0.04 + slR * 0.1) * sp2 + badR * 12;
  const cool = 0.0048 + sp2 * 0.00016;
  for (let w = 0; w < 4; w++) {
    const side = w % 2 === 0 ? 1 + out : 1 - out;
    c.temp[w] += ((w < 2 ? heatF : heatR) * side - (c.temp[w] - 35) * cool) * dt;
  }
  c.fuel = Math.max(0, c.fuel - c.throttle * 0.028 * dt);
  c.slip = v > 8 ? Math.max(Math.abs(af), Math.abs(ar)) / PEAK : 0;
  c.af = af / PEAK; c.ar = ar / PEAK;
}
