// Assemblage : menus (championnat, course rapide, essais), boucle de jeu, caméras, effets, sons.

import * as THREE from 'three';
import { buildTrack, CIRCUITS, SURF } from './track.js';
import { buildLine, computeProfile } from './line.js';
import { CAR, COMPOUNDS, DIFFS, TEAMS } from './config.js';
import { createRace, updateRace, endSession } from './race.js';
import { createRenderer, createWorld } from './scene.js';
import { createCarModel, poseCar, disposeCar } from './carmodel.js';
import { createHud, fmt } from './hud.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { createFx } from './fx.js';
import { autopilot } from './autopilot.js';
import * as season from './season.js';

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('apex.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('apex.' + k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
  del(k) { try { localStorage.removeItem('apex.' + k); } catch { /* idem */ } },
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

const mobile = matchMedia('(pointer: coarse)').matches;
const R0 = createRenderer($('gl'), mobile);
const camera = new THREE.PerspectiveCamera(65, 1, 0.15, 6000);
const hud = createHud();
const input = createInput();
const audio = createAudio();
audio.setMuted(store.get('mute', false));
// boutons haut-parleur (menu, course tactile, pause) : même état partout, mémorisé
const SPEAKER = on => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>${on
  ? '<path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/>'
  : '<path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'}</svg>`;
function syncSound() {
  const on = !audio.isMuted();
  for (const b of document.querySelectorAll('.snd')) { b.innerHTML = SPEAKER(on) + (b.id === 'muteBtn' ? `<span>${on ? 'Son activé' : 'Son coupé'}</span>` : ''); b.classList.toggle('off', !on); }
}
function toggleSound() { audio.toggleMute(); store.set('mute', audio.isMuted()); syncSound(); if (typeof syncPause === 'function' && R) syncPause(); }
document.getElementById('muteBtn').onclick = () => { audio.start(); toggleSound(); };
syncSound();

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  R0.renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------- circuits ----------
const cache = new Map();
function trackData(def) {
  if (!cache.has(def.id)) {
    const T = buildTrack(def), line = buildLine(T);
    const ref = computeProfile(T, line, { mu: COMPOUNDS.M.mu, mass: CAR.mass + 15 });
    cache.set(def.id, { T, line, ref });
  }
  return cache.get(def.id);
}
let cur = null, world = null, fx = null, menuS = 0, loading = null;
// Charge un circuit ; un second appel pendant le chargement attend le même chargement
function useTrack(def) {
  if (cur && cur.T.def.id === def.id && !loading) return Promise.resolve();
  if (loading && loading.id === def.id) return loading.p;
  const prev = loading ? loading.p : Promise.resolve();
  const p = prev.then(async () => {
    if (cur && cur.T.def.id === def.id) return;
    $('loading').hidden = false;
    await nextFrame();
    world?.dispose();
    cur = trackData(def);
    world = createWorld(R0, cur.T, cur.line, cur.ref.vfwd);
    fx = createFx(world.scene);
    hud.setTrack(cur.T);
    menuS = 0;
  }).finally(() => {
    if (loading && loading.p === p) { loading = null; $('loading').hidden = true; }
  });
  loading = { id: def.id, p };
  return p;
}
const circuit = id => CIRCUITS.find(c => c.id === id) || CIRCUITS[0];
const lapsFor = (def, v) => (v <= 1 ? Math.max(3, Math.round(def.tours * v)) : v);
const gpName = def => (/^[AÉEIOU]/.test(def.gp) ? `Grand Prix d'${def.gp}` : `Grand Prix de ${def.gp}`);

// ---------- réglages ----------
const opts = Object.assign({
  tab: 'saison', circuit: 'be-1925', laps: 5, diff: 1, grid: 10, compound: 'M', team: 0, code: 'MOI',
  tc: true, abs: true, auto: true, brakeAssist: true, steerAssist: mobile, touchMode: 'glisser', full: false, mirror: true,
}, store.get('opts2', {}));
const saveOpts = () => store.set('opts2', opts);
let S = store.get('season', null);
const saveSeason = () => store.set('season', S);

const DIST = [[5, '5 tours'], [10, '10 tours'], [0.25, '25 %'], [0.5, '50 %'], [1, '100 %']];
const TABS = [['saison', 'Championnat'], ['course', 'Course rapide'], ['essais', 'Essais libres']];

// Ligne de boutons ; isSel dit si une valeur est choisie, pick l'applique
function field(label, items, isSel, pick, extra = '') {
  const f = document.createElement('div');
  f.className = 'field';
  f.innerHTML = `<label>${label}</label><div class="seg"></div>${extra}`;
  const seg = f.querySelector('.seg');
  for (const [val, text, color] of items) {
    const b = document.createElement('button');
    b.textContent = text;
    if (color) { b.className = 'team'; b.style.background = color; b.title = TEAMS[val].nom; b.setAttribute('aria-label', TEAMS[val].nom); }
    if (isSel(val)) b.classList.add('sel');
    b.onclick = () => { pick(val); saveOpts(); buildMenu(); };
    seg.appendChild(b);
  }
  return f;
}
const optField = (label, key, items, extra) => field(label, items, v => opts[key] === v, v => { opts[key] = v; }, extra);

function circuitField() {
  const f = document.createElement('div');
  f.className = 'field';
  f.innerHTML = `<label>Circuit</label><select id="circuitSel">${CIRCUITS.map(c =>
    `<option value="${c.id}"${c.id === opts.circuit ? ' selected' : ''}>${esc(c.gp)} — ${esc(c.nom)}</option>`).join('')}</select>`;
  f.querySelector('select').onchange = e => { opts.circuit = e.target.value; saveOpts(); buildMenu(); };
  return f;
}
const teamField = () => optField('Écurie', 'team', TEAMS.map((t, k) => [k, '', t.c1]), `<span class="teamname">${esc(TEAMS[opts.team].nom)}</span>`);
// Réglages secondaires (aides, commandes tactiles, code pilote) dans un bloc repliable
const AIDS = [['tc', 'Antipatinage'], ['abs', 'ABS'], ['auto', 'Boîte auto'], ['brakeAssist', 'Aide au freinage'], ['steerAssist', 'Aide à la direction']];
function assistFields() {
  const box = document.createElement('details');
  box.className = 'more';
  box.open = opts.moreOpen ?? !narrow();
  box.ontoggle = () => { opts.moreOpen = box.open; saveOpts(); };
  const on = AIDS.filter(([k]) => opts[k]).length;
  box.innerHTML = `<summary>Réglages <span>${on} aide${on > 1 ? 's' : ''} activée${on > 1 ? 's' : ''} · pilote ${esc(opts.code || 'MOI')}</span></summary>`;
  const grid = document.createElement('div');
  grid.className = 'switches';
  for (const [k, label] of AIDS) {
    const b = document.createElement('button');
    b.className = 'switch';
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(!!opts[k]));
    b.innerHTML = `<i></i><span>${label}</span><small>${opts[k] ? 'Activé' : 'Coupé'}</small>`;
    b.onclick = () => { opts[k] = !opts[k]; saveOpts(); buildMenu(); };
    grid.appendChild(b);
  }
  box.appendChild(grid);
  if (mobile) box.appendChild(optField('Tactile', 'touchMode', [['glisser', 'Glisser pour tourner'], ['inclinaison', 'Incliner le téléphone']]));
  const code = document.createElement('div');
  code.className = 'field';
  code.innerHTML = `<label for="code">Pilote</label><input id="code" maxlength="3" value="${esc(opts.code)}" spellcheck="false" autocomplete="off">`;
  code.querySelector('input').oninput = e => { opts.code = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3); saveOpts(); };
  box.appendChild(code);
  return box;
}
// Bouton principal : collé en bas du panneau, toujours visible même quand on fait défiler
function cta(text, fn) {
  const bar = document.createElement('div');
  bar.className = 'cta';
  bar.appendChild(button(text, 'primary', fn));
  return bar;
}
const narrow = () => window.innerWidth < 700 || window.innerHeight < 560;
const button = (text, cls, fn) => { const b = document.createElement('button'); b.textContent = text; if (cls) b.className = cls; b.onclick = fn; return b; };

function standingsTable(rows, limit, kind) {
  const d = document.createElement('div');
  d.className = 'tbl';
  const mine = r => (kind === 'team' ? r.team === S?.team : r.isPlayer);
  const me = rows.find(mine);
  let list = rows.slice(0, limit);
  if (me && !list.includes(me)) list = list.concat([me]);
  d.innerHTML = list.map(r => {
    const tm = TEAMS[r.team];
    const name = kind === 'team' ? tm.nom : r.isPlayer ? `${r.code} (vous)` : r.nom;
    return `<div class="r${mine(r) ? ' me' : ''}"><span>${r.pos}</span><span class="c" style="background:${tm.c1}"></span>` +
      `<span>${esc(name)}</span><span class="d">${kind === 'team' ? '' : esc(tm.nom)}</span><span class="a">${r.pts} pts</span></div>`;
  }).join('');
  return d;
}

let confirmQuit = false;
function buildMenu() {
  const tabs = $('tabs');
  tabs.innerHTML = '';
  for (const [k, text] of TABS) tabs.appendChild(button(text, opts.tab === k ? 'sel' : '', () => { opts.tab = k; confirmQuit = false; saveOpts(); buildMenu(); }));
  const body = $('menuBody');
  body.innerHTML = '';
  if (opts.tab === 'saison') {
    if (!S) {
      body.insertAdjacentHTML('beforeend', '<p class="sub">Chaque manche : qualifications, puis course. 25 points pour la victoire, 1 de plus pour le meilleur tour.</p>');
      body.appendChild(optField('Saison', 'full', [[false, '10 Grands Prix'], [true, `${CIRCUITS.length} Grands Prix`]]));
      body.appendChild(optField('Distance', 'laps', DIST));
      body.appendChild(optField('Adversaires', 'diff', DIFFS.map((d, k) => [k, d.nom])));
      body.appendChild(teamField());
      body.appendChild(assistFields());
      body.appendChild(cta('Lancer la saison', () => {
        S = season.newSeason({ team: opts.team, code: opts.code || 'MOI', diff: opts.diff, laps: opts.laps, full: opts.full });
        saveSeason(); buildMenu();
      }));
    } else if (season.finished(S)) {
      const ds = season.driverStandings(S), champ = ds[0], me = ds.find(r => r.isPlayer);
      body.insertAdjacentHTML('beforeend', `<div class="card"><div class="round">Saison terminée</div><div class="gp">${champ.isPlayer ? 'Vous êtes champion du monde !' : `Champion : ${esc(champ.nom)}`}</div>` +
        `<div class="cir">Vous terminez ${me.pos}${me.pos === 1 ? 'er' : 'e'} avec ${me.pts} points et ${me.wins} victoire${me.wins > 1 ? 's' : ''}.</div></div>`);
      body.insertAdjacentHTML('beforeend', '<h3>Pilotes</h3>');
      body.appendChild(standingsTable(ds, 10));
      body.insertAdjacentHTML('beforeend', '<h3>Constructeurs</h3>');
      body.appendChild(standingsTable(season.teamStandings(S), 5, 'team'));
      body.appendChild(cta('Nouvelle saison', () => { S = null; store.del('season'); buildMenu(); }));
    } else {
      const def = season.circuitOf(S);
      const cal = S.calendar.map((id, k) => `<i class="${k < S.round ? 'done' : k === S.round ? 'now' : ''}">${esc(circuit(id).gp)}</i>`).join('');
      const gridPos = S.grid ? S.grid.indexOf(0) + 1 : 0;
      body.insertAdjacentHTML('beforeend', `<div class="card"><div class="round">Manche ${S.round + 1} sur ${S.calendar.length} · adversaires ${DIFFS[S.diff].nom.toLowerCase()} · ${lapsFor(def, S.laps)} tours</div>` +
        `<div class="gp">${esc(gpName(def))}</div><div class="cir">${esc(def.nom)} · ${(def.officiel / 1000).toFixed(3)} km</div><div class="cal">${cal}</div></div>`);
      body.insertAdjacentHTML('beforeend', '<h3>Classement des pilotes</h3>');
      body.appendChild(standingsTable(season.driverStandings(S), 6));
      body.insertAdjacentHTML('beforeend', '<h3>Constructeurs</h3>');
      body.appendChild(standingsTable(season.teamStandings(S), 3, 'team'));
      body.appendChild(assistFields());
      body.appendChild(button(confirmQuit ? 'Confirmer : abandonner la saison' : 'Abandonner la saison', 'danger', () => {
        if (!confirmQuit) { confirmQuit = true; buildMenu(); return; }
        S = null; store.del('season'); confirmQuit = false; buildMenu();
      }));
      body.appendChild(S.stage === 'qualif'
        ? cta('Qualifications', () => startSeasonSession('qualif'))
        : cta(`Course : départ P${gridPos}`, () => startSeasonSession('course')));
    }
  } else {
    body.appendChild(circuitField());
    if (opts.tab === 'course') {
      body.appendChild(optField('Distance', 'laps', DIST));
      body.appendChild(optField('Adversaires', 'diff', DIFFS.map((d, k) => [k, d.nom])));
      body.appendChild(optField('Départ', 'grid', [[1, 'Pole'], [5, '5e'], [10, '10e'], [15, '15e'], [20, 'Dernier']]));
    }
    body.appendChild(optField('Pneus', 'compound', Object.entries(COMPOUNDS).map(([k, c]) => [k, c.nom])));
    body.appendChild(teamField());
    body.appendChild(assistFields());
    const best = store.get('records', {})[opts.circuit];
    if (best) body.insertAdjacentHTML('beforeend', `<p class="record">Votre record ici : ${fmt(best)}</p>`);
    body.appendChild(cta(opts.tab === 'course' ? 'Prendre le départ' : 'Aller en piste', () => startQuick()));
  }
  // en fond, survol du circuit concerné
  const def = opts.tab === 'saison' && S && !season.finished(S) ? season.circuitOf(S) : circuit(opts.circuit);
  if (state === 'menu') useTrack(def);
}

// ---------- séances ----------
// Accès depuis la console. apex.demo = 0.9 : la voiture se pilote seule ; apex.warp = 4 : temps accéléré.
const dbg = window.apex = { camera, renderer: R0.renderer, get race() { return R; }, get world() { return world; }, get loop() { return { state, paused, shown, finT }; }, circuits: CIRCUITS, useTrack, opts, demo: 0, warp: 1 };

let R = null, models = [], state = 'menu', paused = false, kind = null;
let camMode = store.get('cam', 0), camPsi = 0, camY = 0, shake = 0, finT = 0, shown = false, lastLights = 0;
let hints = {};
let wake = null;

function clearCars() {
  for (const m of models) { world.scene.remove(m.group); disposeCar(m); }
  models = [];
  fx?.clear();
}

async function startSession(def, raceOpts, k) {
  audio.start();
  if (opts.touchMode === 'inclinaison') await input.askTilt();
  if (models.length) clearCars();
  await useTrack(def);
  kind = k;
  R = createRace(cur.T, cur.line, {
    ...raceOpts, code: opts.code || 'MOI', tc: opts.tc, abs: opts.abs, auto: opts.auto,
    brakeAssist: opts.brakeAssist, steerAssist: opts.steerAssist,
  });
  R.def = def;
  models = R.cars.map(c => {
    const tm = TEAMS[c.team];
    const helmet = c.isPlayer ? '#ffffff' : `hsl(${(c.id * 67) % 360} 70% 50%)`;
    const m = createCarModel(tm.c1, tm.c2, helmet, c.isPlayer ? 1 : c.id + 1);
    world.scene.add(m.group);
    return m;
  });
  world.setPlayerBox(raceOpts.team);
  hud.start(R);
  $('menu').hidden = true; $('pause').hidden = true; $('results').hidden = true;
  $('endQuali').hidden = R.mode !== 'qualif';
  state = 'course'; paused = false; finT = 0; shown = false; shake = 0; lastLights = 0;
  hints = { drs: 0, last: false, drsWas: false, pitWas: false };
  camPsi = R.player.psi; camY = cur.T.hAt(R.player.s) + 2;
  input.setTouch(mobile, opts.touchMode);
  input.recenter();
  document.body.classList.toggle('touching', mobile);
  try { wake = await navigator.wakeLock?.request('screen'); } catch { wake = null; }
  const intro = { qualif: `Qualifications : ${R.laps} tours chronométrés en pneus tendres`, essais: 'Essais libres : le chrono démarre sur la ligne' }[R.mode];
  if (intro) hud.msg(intro, 'info', 4500);
}

function startQuick() {
  const def = circuit(opts.circuit);
  if (opts.tab === 'course') {
    startSession(def, { mode: 'course', laps: lapsFor(def, opts.laps), diff: opts.diff, grid: opts.grid, compound: opts.compound, team: opts.team }, 'rapide');
  } else startSession(def, { mode: 'essais', compound: opts.compound, team: opts.team, diff: opts.diff }, 'essais');
}

function startSeasonSession(mode) {
  const def = season.circuitOf(S);
  if (mode === 'qualif') startSession(def, { mode: 'qualif', team: S.team, diff: S.diff, compound: 'S' }, 'saison');
  else startSession(def, { mode: 'course', laps: lapsFor(def, S.laps), diff: S.diff, gridOrder: S.grid, compound: opts.compound, team: S.team }, 'saison');
}

function toMenu() {
  clearCars();
  R = null; state = 'menu'; paused = false;
  hud.hide();
  input.setTouch(false);
  document.body.classList.remove('touching');
  wake?.release?.(); wake = null;
  $('menu').hidden = false; $('pause').hidden = true; $('results').hidden = true;
  buildMenu();
}

function setPaused(p) {
  paused = p;
  $('pause').hidden = !p;
  if (p) { $('retire').hidden = R.mode !== 'course' || R.phase === 'fini'; syncPause(); }
  if (p) audio.suspend(); else audio.resume();
}

function showResults() {
  shown = true;
  const rows = R.results;
  if (!rows) { toMenu(); return; }
  const me = rows.find(r => r.isPlayer);
  const th = n => `${n}${n === 1 ? 'er' : 'e'}`;
  if (R.mode === 'qualif') {
    $('rtitle').textContent = me.time ? `Qualifications : ${th(me.pos)}` : 'Qualifications : aucun tour valable';
    $('rsub').textContent = `${gpName(R.def)} · ${R.def.nom}. La grille de départ suit ce classement.`;
    $('rtable').innerHTML = `<div class="tbl">${rows.map(r => {
      const tm = TEAMS[r.team];
      return `<div class="r${r.isPlayer ? ' me' : ''}"><span>${r.pos}</span><span class="c" style="background:${tm.c1}"></span>` +
        `<span>${esc(r.isPlayer ? r.code : r.nom)}</span><span class="d">${esc(tm.nom)}</span>` +
        `<span class="a">${r.pos === 1 ? fmt(r.time) : r.time ? '+' + r.gap.toFixed(3) : '—'}</span></div>`;
    }).join('')}</div>`;
    if (kind === 'saison') { season.setGrid(S, rows); saveSeason(); }
    $('rnext').textContent = kind === 'saison' ? 'Passer à la course' : 'Retour au menu';
    $('rnext').onclick = kind === 'saison' ? () => startSeasonSession('course') : toMenu;
  } else {
    $('rtitle').textContent = me.dnf ? 'Abandon' : me.pos === 1 ? 'Victoire !' : me.pos <= 3 ? `Podium : ${th(me.pos)}` : `Arrivée : ${th(me.pos)}`;
    const gained = kind === 'saison' ? season.addRace(S, rows) : null;
    if (gained) saveSeason();
    $('rsub').textContent = `${gpName(R.def)} · ${R.laps} tours` + (gained ? ` · ${gained[0] ? `+${gained[0]} point${gained[0] > 1 ? 's' : ''} pour vous` : 'pas de point cette fois'}` : '');
    $('rtable').innerHTML = `<div class="tbl">${rows.map(r => {
      const tm = TEAMS[r.team];
      const time = r.dnf ? 'Abandon' : r.pos === 1 ? fmt(r.total) : `+${r.gap.toFixed(3)}`;
      return `<div class="r${r.isPlayer ? ' me' : ''}"><span>${r.pos}</span><span class="c" style="background:${tm.c1}"></span>` +
        `<span>${esc(r.isPlayer ? r.code : r.nom)}${gained && gained[r.id] ? ` <span class="plus">+${gained[r.id]}</span>` : ''}</span>` +
        `<span class="a${r.fastest ? ' fast' : ''}">${fmt(r.best)}</span><span class="a">${time}</span></div>`;
    }).join('')}</div>`;
    $('rnext').textContent = kind === 'saison' ? 'Continuer la saison' : 'Rejouer';
    $('rnext').onclick = kind === 'saison' ? () => { opts.tab = 'saison'; toMenu(); } : startQuick;
  }
  $('results').hidden = false;
}

$('resume').onclick = () => setPaused(false);
$('retire').onclick = () => { setPaused(false); R.player.dnf = true; R.events.push({ type: 'msg', text: 'Abandon', kind: 'bad' }); };
// réglages rapides dans la pause : son, boîte, rétroviseur et toutes les aides
function syncPause() {
  const c = R?.player.phys;
  const setSw = (id, on, txt) => { const b = $(id); b.setAttribute('aria-checked', String(on)); b.querySelector('small').textContent = txt; };
  setSw('pSound', !audio.isMuted(), audio.isMuted() ? 'Coupé' : 'Activé');
  if (c) {
    setSw('pGear', c.auto, c.auto ? 'Automatique' : 'Manuelle : − et +');
    setSw('pTc', c.tc, c.tc ? 'Activé' : 'Coupé');
    setSw('pMirror', opts.mirror, opts.mirror ? 'Affiché' : 'Masqué');
    setSw('pAbs', c.abs, c.abs ? 'Activé' : 'Coupé');
    setSw('pBrake', R.player.brakeAssist, R.player.brakeAssist ? 'Activée' : 'Coupée');
    setSw('pSteer', R.player.steerAssist, R.player.steerAssist ? 'Activée' : 'Coupée');
  }
}
$('pSound').onclick = () => toggleSound();
$('pGear').onclick = () => { const c = R.player.phys; c.auto = !c.auto; opts.auto = c.auto; saveOpts(); syncPause(); };
$('pAbs').onclick = () => { const c = R.player.phys; c.abs = !c.abs; opts.abs = c.abs; saveOpts(); syncPause(); };
$('pBrake').onclick = () => { const P = R.player; P.brakeAssist = !P.brakeAssist; opts.brakeAssist = P.brakeAssist; saveOpts(); syncPause(); };
$('pSteer').onclick = () => { const P = R.player; P.steerAssist = !P.steerAssist; opts.steerAssist = P.steerAssist; saveOpts(); syncPause(); };
$('pMirror').onclick = () => { mirror.toggle(); syncPause(); };
$('pTc').onclick = () => { const c = R.player.phys; c.tc = !c.tc; opts.tc = c.tc; saveOpts(); syncPause(); };
$('restart').onclick = () => { setPaused(false); if (kind === 'saison') startSeasonSession(R.mode); else startQuick(); };
$('quit').onclick = toMenu;
$('endQuali').onclick = () => { setPaused(false); endSession(R); };
$('rback').onclick = toMenu;
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'course' && !shown) setPaused(true); });

// ---------- événements de course ----------
function handleEvents() {
  const P = R.player, T = cur.T;
  for (const e of R.events) {
    if (e.type === 'msg') hud.msg(e.text, e.kind);
    else if (e.type === 'hit') {
      audio.hit(e.force);
      shake = Math.min(1, shake + e.force / 12);
      fx.sparks(e.x, T.hAt(P.s), e.z, e.force, P.phys.vx * Math.cos(P.psi), P.phys.vx * Math.sin(P.psi));
    } else if (e.type === 'lap') hud.msg(e.valid ? `Tour ${fmt(e.t)}` : `Tour annulé (${fmt(e.t)})`, e.valid ? 'info' : 'warn');
    else if (e.type === 'best') {
      const best = store.get('records', {});
      if (!best[R.def.id] || e.t < best[R.def.id]) { best[R.def.id] = e.t; store.set('records', best); hud.msg(`Record personnel ${fmt(e.t)}`, 'best', 4000); }
    } else if (e.type === 'flag') hud.msg('Drapeau à damier', 'info', 4000);
    else if (e.type === 'pit') { hud.msg(e.repair ? 'Arrêt : pneus et aileron…' : 'Arrêt au stand…', 'info', e.t * 1000); audio.pitGuns(); }
    else if (e.type === 'go') audio.beep(1320, 0.3);
    else if (e.type === 'debris') {
      const c = P.phys, cp = Math.cos(c.psi), sp = Math.sin(c.psi);
      fx.debris(c.x + cp * 2.8, P.y ?? T.hAt(P.s), c.z + sp * 2.8, cp * c.vx, sp * c.vx, e.n);
    }
  }
  R.events.length = 0;
  if (R.phase === 'grille' && R.lights > lastLights) audio.beep(660, 0.15);
  lastLights = R.lights;

  if (P.drsAvail && !hints.drsWas && hints.drs < 3) { hints.drs++; hud.msg(mobile ? 'DRS disponible' : 'DRS disponible : Espace', 'good', 2200); }
  hints.drsWas = P.drsAvail;
  if (P.inPit && !hints.pitWas && R.phase === 'course' && !P.pitAuto) hud.msg('Voie des stands, 80 km/h : arrêtez-vous sur votre emplacement', 'info', 5000);
  hints.pitWas = P.inPit;
  if (R.mode === 'course' && P.lap === R.laps && !hints.last) { hints.last = true; hud.msg('Dernier tour', 'info'); }
}

// ---------- caméras ----------
const CAMS = ['Poursuite', 'Poursuite rapprochée', 'Caméra embarquée', 'Cockpit'];
const angDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
};
// Élargit l'angle vertical sur un écran en hauteur pour garder un champ horizontal jouable
const fovFor = f => (camera.aspect < 1 ? Math.min(105, 2 * Math.atan(Math.tan(f * Math.PI / 360) / Math.max(camera.aspect, 0.45) * 0.72) * 180 / Math.PI) : f);

function updateCamera(dt) {
  const T = cur.T, P = R.player, c = P.phys;
  const carY = P.y;
  const jx = (Math.random() - 0.5) * shake * 0.25, jy = (Math.random() - 0.5) * shake * 0.2;
  shake = Math.max(0, shake - dt * 2.5);
  let fov;
  if (camMode <= 1) {
    // la caméra suit la direction du déplacement avec un peu de retard : les glissades se voient
    const drift = Math.atan2(c.vy, Math.max(Math.abs(c.vx), 8));
    camPsi += angDiff(c.psi + drift * 0.6, camPsi) * Math.min(1, dt * 7);
    // écran en hauteur : caméra plus haute et regard plus loin, pour voir la route et non le ciel
    const tall = camera.aspect < 1;
    const dist = (camMode === 0 ? 7.4 : 5.9) * (tall ? 1.25 : 1), h = (camMode === 0 ? 2.6 : 1.8) + (tall ? 1.6 : 0);
    const ahead = tall ? 24 : 7;
    const cp = Math.cos(camPsi), sp = Math.sin(camPsi);
    const ground = T.hAt(P.s - dist) + 1.1;
    camY += (Math.max(carY + h, ground) - camY) * Math.min(1, dt * 10);
    camera.position.set(c.x - cp * dist + jx, camY + jy, c.z - sp * dist + jx);
    camera.lookAt(c.x + cp * ahead, T.hAt(P.s + ahead) + (tall ? 0.2 : 0.9), c.z + sp * ahead);
    fov = 58 + c.speed * 0.17;
  } else {
    // caméras embarquées : solidaires de la voiture, tangage compris
    const cp = Math.cos(c.psi), sp = Math.sin(c.psi);
    const lx = camMode === 2 ? -0.12 : 0.3, ly = camMode === 2 ? 1.22 : 0.69;
    const vib = c.speed * 0.00012;
    const pitch = P.pitch || 0, ahead = 30;
    camera.position.set(c.x + cp * lx + jx, carY + ly + lx * Math.sin(pitch) + jy + (Math.random() - 0.5) * vib, c.z + sp * lx + jx);
    camera.lookAt(c.x + cp * ahead, carY + ly - (camMode === 2 ? 1.8 : 0.5) + Math.tan(pitch) * ahead, c.z + sp * ahead);
    fov = 76 + c.speed * 0.08;
    camPsi = c.psi; camY = carY + 2;
  }
  fov = fovFor(fov);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix(); }
  const pm = models[R.cars.indexOf(R.player)];
  pm.helmet.visible = pm.pillar.visible = camMode !== 3;
  world.follow(c.x, carY, c.z);
}

// Survol du circuit derrière le menu
function menuCamera(dt) {
  const T = cur.T;
  menuS = T.wrap(menuS + dt * 30);
  const a = T.posAt(menuS, 0), b = T.posAt(menuS + 110, 0);
  camera.position.set(a.x - Math.cos(a.psi) * 30, a.y + 34, a.z - Math.sin(a.psi) * 30);
  camera.lookAt(b.x, b.y, b.z);
  const f = fovFor(55);
  if (Math.abs(camera.fov - f) > 0.01) { camera.fov = f; camera.updateProjectionMatrix(); }
  world.follow(b.x, b.y, b.z);
}

// Altitude et tangage d'une voiture d'après sa position sur le circuit
function placeOnTrack(car) {
  const T = cur.T, i = T.idx(car.s);
  car.y = T.hAt(car.s);
  car.pitch = Math.atan(T.slope[i] * Math.cos(car.psi - T.psi[i]));
}

// Régime approximatif d'une voiture IA d'après sa vitesse (pour le son)
function aiRpm(v) {
  const g = CAR.gearV.findIndex(gv => v < gv * 0.96);
  return Math.max(5000, v / CAR.gearV[g < 0 ? 7 : g] * CAR.rpmMax);
}

// ---------- rétroviseur ----------
// Une caméra derrière l'aileron arrière regarde vers l'arrière ; l'image est rendue dans une texture
// (une image sur deux sur téléphone), puis collée inversée à l'emplacement du cadre #mirror.
const mirror = (() => {
  const cam = new THREE.PerspectiveCamera(20, 3.4, 0.5, 6000);
  const rt = new THREE.WebGLRenderTarget(16, 16);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: rt.texture, side: THREE.DoubleSide, depthTest: false }));
  quad.scale.x = -1; // image inversée gauche-droite, comme dans un vrai miroir
  const quadScene = new THREE.Scene(); quadScene.add(quad);
  const frame = $('mirror');
  let rect = null, n = 0;
  const syncFrame = () => { frame.classList.toggle('off', !opts.mirror); };
  return {
    syncFrame,
    toggle() { opts.mirror = !opts.mirror; saveOpts(); syncFrame(); return opts.mirror; },
    render(renderer) {
      if (!opts.mirror || state === 'menu' || !R || $('hud').hidden) return;
      rect = frame.getBoundingClientRect();
      if (rect.width < 10) return;
      const pr = renderer.getPixelRatio(), w = Math.round(rect.width * pr * 0.85), h = Math.round(rect.height * pr * 0.85);
      if (rt.width !== w || rt.height !== h) { rt.setSize(w, h); n = 0; }
      if (!R0.mobile || n++ % 2 === 0) {
        const T = cur.T, c = R.player.phys, cp = Math.cos(c.psi), sp = Math.sin(c.psi), y = R.player.y;
        cam.aspect = rect.width / rect.height; cam.updateProjectionMatrix();
        cam.position.set(c.x - cp * 3.3, y + 1.05, c.z - sp * 3.3);
        cam.lookAt(c.x - cp * 60, T.hAt(R.player.s - 57) + 0.6, c.z - sp * 60);
        const au = renderer.shadowMap.autoUpdate;
        renderer.shadowMap.autoUpdate = false; // les ombres viennent d'être calculées pour la vue principale
        renderer.setRenderTarget(rt);
        renderer.render(world.scene, cam);
        renderer.setRenderTarget(null);
        renderer.shadowMap.autoUpdate = au;
      }
      const H = window.innerHeight;
      renderer.autoClear = false;
      renderer.setViewport(rect.left + 3, H - rect.bottom + 3, rect.width - 6, rect.height - 6);
      renderer.setScissor(rect.left + 3, H - rect.bottom + 3, rect.width - 6, rect.height - 6);
      renderer.setScissorTest(true);
      renderer.render(quadScene, quadCam);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, window.innerWidth, H);
      renderer.autoClear = true;
    },
  };
})();
mirror.syncFrame();

// ---------- boucle ----------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const inp = input.read();
  if (inp.mute) { toggleSound(); if (R) hud.msg(audio.isMuted() ? 'Son coupé' : 'Son activé', 'info', 1200); }
  if (!world) return;

  if (state === 'menu' || !R) {
    menuCamera(dt);
    world.setLights(0);
    audio.update({ rpm: 4000, throttle: 0, speed: 0, slip: 0, rough: 0, active: false });
  } else {
    if (inp.pause && !shown) setPaused(!paused);
    if (!paused && dt > 0) {
      const P = R.player, c = P.phys;
      if (inp.cam) { camMode = (camMode + 1) % CAMS.length; store.set('cam', camMode); hud.msg(CAMS[camMode], 'info', 1200); }
      if (inp.tc) { c.tc = !c.tc; hud.msg(`Antipatinage ${c.tc ? 'activé' : 'coupé'}`); }
      if (inp.abs) { c.abs = !c.abs; hud.msg(`ABS ${c.abs ? 'activé' : 'coupé'}`); }
      if (inp.auto) { c.auto = !c.auto; hud.msg(c.auto ? 'Boîte automatique' : 'Boîte manuelle'); }
      if (inp.mirror) hud.msg(mirror.toggle() ? 'Rétroviseur affiché' : 'Rétroviseur masqué', 'info', 1200);

      for (let k = 0; k < (dbg.warp || 1); k++) {
        const ctl = dbg.demo && R.phase !== 'grille' ? Object.assign(autopilot(R, cur.ref.vlim, dbg.demo), { drs: P.drsAvail && !c.drs }) : inp;
        updateRace(R, dt, ctl);
        handleEvents();
      }
      for (const car of R.cars) placeOnTrack(car);
      R.cars.forEach((car, k) => {
        if (car.isPlayer) poseCar(models[k], { ...car, v: c.vx, compound: c.compound, braking: c.brake > 0.5 }, dt, c.axf, c.ayf,
          { dmg: c.dmg, harvest: c.brake > 0.1 && c.ers < 1 });
        else poseCar(models[k], car, dt, car.acc, 0);
      });

      // fumée de pneus, poussière hors piste
      const cp = Math.cos(c.psi), sp = Math.sin(c.psi);
      const wx = cp * c.vx - sp * c.vy, wz = sp * c.vx + cp * c.vy;
      if (c.speed > 8) {
        const heavy = c.lock || c.spin ? 0.9 : Math.max(0, c.slip - 1.15) * 0.8;
        const back = c.spin ? -1.6 : 1.9;
        if (heavy > 0) for (const s of [-1, 1]) fx.smoke(c.x + sp * 0.8 * s + cp * back, P.y, c.z - cp * 0.8 * s + sp * back, wx, wz, heavy);
        if (P.surf === SURF.GRASS || P.surf === SURF.GRAVEL) fx.dust(c.x - cp * 2, P.y, c.z - sp * 2, wx, wz, P.surf === SURF.GRAVEL);
      }
      // moteur touché : il fume
      if (c.dmg.engine > 0.25) fx.smoke(c.x - cp * 1.2, P.y + 0.6, c.z - sp * 1.2, wx * 0.5, wz * 0.5, Math.min(0.8, c.dmg.engine));
      fx.update(dt, R0.renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360)));

      $('touch').classList.toggle('manual', !c.auto);
      updateCamera(dt);
      world.setLights(R.phase === 'grille' ? R.lights : 0);
      hud.update(R, dt);

      // les deux adversaires les plus proches, pour le son
      const near = R.cars.filter(a => !a.isPlayer).map(a => ({ a, d: Math.hypot(a.x - c.x, a.z - c.z) }))
        .filter(o => o.d < 90).sort((p, q) => p.d - q.d).slice(0, 2)
        .map(({ a, d }) => {
          const dx = a.x - c.x, dz = a.z - c.z;
          const closing = -((dx * (Math.cos(a.psi) * a.v - wx)) + (dz * (Math.sin(a.psi) * a.v - wz))) / Math.max(d, 1);
          return { rpm: aiRpm(a.v), dist: d, side: (dx * -sp + dz * cp) / Math.max(d, 1), closing };
        });
      audio.update({
        rpm: c.rpm, throttle: c.throttle, speed: c.speed, slip: c.lock || c.spin ? 2 : c.slip, shift: c.shiftT,
        rough: P.surf === SURF.KERB ? 0.55 : P.surf === SURF.GRASS || P.surf === SURF.GRAVEL ? 1 : 0,
        active: P.hold <= 0, harvest: c.brake > 0.1 && c.ers < 1, boost: c.boost,
      }, near);
      if (R.phase === 'fini' && !shown) { finT += dt; if (finT > (R.mode === 'qualif' ? 1.5 : 3.5)) showResults(); }
    }
  }
  R0.renderer.render(world.scene, camera);
  mirror.render(R0.renderer);
}

buildMenu();
requestAnimationFrame(frame);
