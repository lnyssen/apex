// Affichage en course : classement, chronos, compteur, pneus, dégâts, batterie, carte, messages.

import { CAR, COMPOUNDS, TEAMS } from './config.js';

const $ = id => document.getElementById(id);

export function fmt(t) {
  if (!t || !Number.isFinite(t)) return '—';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

// Couleur d'un pneu : bleu froid, vert dans la fenêtre, rouge surchauffé ; plus sombre s'il est usé
function tyreColor(temp, wear) {
  const h = temp < 95 ? 200 - Math.max(0, Math.min(1, (temp - 60) / 35)) * 75 : temp > 108 ? Math.max(0, 125 - (temp - 108) * 4) : 125;
  return `hsl(${h} 70% ${Math.max(22, 52 - wear * 30)}%)`;
}

export function createHud() {
  const el = {};
  for (const id of ['hud', 'tower', 'lap', 'laps', 'lapLabel', 'lights', 'msg', 'pos', 'npos', 'tcur', 'tlast', 'tbest', 'penrow', 'tpen',
    'map', 'w0', 'w1', 'w2', 'w3', 'compL', 'wearP', 'tempP', 'nextC', 'leds', 'pbrake', 'pthr', 'gear', 'speed',
    'drs', 'btc', 'babs', 'bbox', 'bpit', 'fuelv', 'posbox', 'ers', 'ersbar', 'dmg', 'mgear', 'mspeed', 'mdrs', 'mers', 'mdmg']) el[id] = $(id);
  for (let k = 0; k < 15; k++) el.leds.appendChild(document.createElement('i'));
  const leds = [...el.leds.children];
  const lamps = [...el.lights.children];
  const g = el.map.getContext('2d');
  let T = null, path = null, mx, mz;
  let rows = [], towerT = 0, lastText = {}, qualPos = 0;
  const set = (key, text) => { if (lastText[key] !== text) { lastText[key] = text; el[key].textContent = text; } };
  const compact = () => window.innerHeight < 560 || window.innerWidth < 700;
  // avec les commandes tactiles : trois lignes seulement (devant, soi, derrière)
  const tiny = () => document.body.classList.contains('touching');

  function drawMap(R) {
    g.clearRect(0, 0, 400, 400);
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 7; g.stroke(path);
    g.strokeStyle = '#1b1e26'; g.lineWidth = 3; g.stroke(path);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(mx(T.x[0]), mz(T.z[0]), 5, 0, 7); g.fill();
    for (const c of R.cars) {
      if (c.isPlayer) continue;
      g.fillStyle = TEAMS[c.team].c1; g.strokeStyle = '#000'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(mx(c.x), mz(c.z), 6.5, 0, 7); g.fill(); g.stroke();
    }
    const P = R.player;
    g.fillStyle = '#fff'; g.strokeStyle = '#e8002d'; g.lineWidth = 4;
    g.beginPath(); g.arc(mx(P.x), mz(P.z), 9, 0, 7); g.fill(); g.stroke();
  }

  // En course : l'ordre en piste. En qualifications : la feuille des temps.
  function drawTower(R) {
    let list;
    if (R.mode === 'qualif') {
      const P = R.player;
      list = R.board.map(b => ({ ...b, isPlayer: false })).concat([{ code: P.code, team: P.team, time: P.bestLap, isPlayer: true }])
        .sort((a, b) => (a.time || 1e9) - (b.time || 1e9));
      qualPos = list.findIndex(r => r.isPlayer) + 1;
    } else list = R.order;
    // sur petit écran : le leader, puis les voitures autour du joueur
    let shown = list.map((c, k) => [c, k]);
    if (tiny()) {
      const me = list.findIndex(c => c.isPlayer);
      const from = Math.max(0, Math.min(list.length - 3, me - 1));
      shown = list.slice(from, from + 3).map((c, k) => [c, from + k]);
    } else if (compact()) {
      const me = list.findIndex(c => c.isPlayer);
      const from = Math.max(1, Math.min(list.length - 5, me - 2));
      shown = [[list[0], 0], ...list.slice(from, from + 5).map((c, k) => [c, from + k])];
    }
    rows.forEach((r, k) => {
      const item = shown[k];
      r.row.hidden = !item;
      if (!item) return;
      const [c, pos] = item;
      r.row.className = c.isPlayer ? 'r me' : 'r';
      r.p.textContent = pos + 1;
      r.c.style.background = TEAMS[c.team].c1;
      r.n.textContent = c.code;
      let gap;
      if (R.mode === 'qualif') {
        r.t.style.borderColor = COMPOUNDS.S.couleur;
        gap = !c.time ? '—' : pos === 0 ? fmt(c.time) : `+${(c.time - list[0].time).toFixed(3)}`;
      } else {
        r.t.style.borderColor = COMPOUNDS[c.compound].couleur;
        if (pos === 0) gap = R.phase === 'grille' ? '' : 'Leader';
        else if (c.inPit) gap = 'Stands';
        else if (c.lapsDown >= 1) gap = `+${c.lapsDown} T`;
        else gap = c.gap > 0 ? `+${c.gap.toFixed(1)}` : '';
      }
      r.g.textContent = gap;
    });
  }

  return {
    setTrack(track) {
      T = track;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < T.n; i++) { x0 = Math.min(x0, T.x[i]); x1 = Math.max(x1, T.x[i]); z0 = Math.min(z0, T.z[i]); z1 = Math.max(z1, T.z[i]); }
      const sc = 340 / Math.max(x1 - x0, z1 - z0);
      mx = x => 200 + (x - (x0 + x1) / 2) * sc; mz = z => 200 + (z - (z0 + z1) / 2) * sc;
      path = new Path2D();
      for (let i = 0; i < T.n; i += 3) path[i ? 'lineTo' : 'moveTo'](mx(T.x[i]), mz(T.z[i]));
      path.closePath();
    },

    start(R) {
      el.hud.hidden = false;
      el.tower.innerHTML = '';
      el.msg.innerHTML = '';
      lastText = {};
      rows = [];
      const race = R.mode === 'course', board = race || R.mode === 'qualif';
      el.tower.hidden = !board;
      el.posbox.hidden = !board;
      el.lights.hidden = !race;
      el.lights.className = '';
      el.lapLabel.textContent = R.mode === 'qualif' ? 'TOUR CHRONO' : 'TOUR';
      el.laps.textContent = R.laps < 999 ? `/${R.laps}` : '';
      for (let k = 0; k < 20; k++) {
        const row = document.createElement('div');
        row.innerHTML = '<span class="p"></span><span class="c"></span><span class="n"></span><span class="t"></span><span class="g"></span>';
        el.tower.appendChild(row);
        rows.push({ row, p: row.children[0], c: row.children[1], n: row.children[2], t: row.children[3], g: row.children[4] });
      }
      el.npos.textContent = '/20';
      towerT = 0;
    },

    hide() { el.hud.hidden = true; },

    msg(text, kind = 'info', ms = 3200) {
      const d = document.createElement('div');
      d.className = kind;
      d.textContent = text;
      el.msg.appendChild(d);
      while (el.msg.children.length > 2) el.msg.firstChild.remove();
      setTimeout(() => d.remove(), ms);
    },

    update(R, dt) {
      const P = R.player, c = P.phys;
      // feux de départ
      if (R.mode === 'course') {
        lamps.forEach((l, k) => l.classList.toggle('on', R.phase === 'grille' && k < R.lights));
        if (R.phase !== 'grille') el.lights.className = 'off';
      }
      // tours, position, chronos
      set('lap', String(Math.max(1, Math.min(P.lap, R.laps))));
      set('pos', String(R.mode === 'qualif' ? qualPos || 20 : P.pos));
      const running = P.lap >= 1 && !P.finished && R.phase !== 'grille';
      set('tcur', running ? fmt(R.time - P.lapStart).slice(0, -2) : '0:00.0');
      el.tcur.classList.toggle('invalid', !P.lapValid);
      set('tlast', fmt(P.lastLap));
      set('tbest', fmt(P.bestLap));
      el.penrow.hidden = !P.penalty;
      if (P.penalty) set('tpen', `+${P.penalty} s`);

      // compteur
      set('speed', String(Math.round(c.speed * 3.6)));
      set('gear', c.reverse ? 'R' : String(c.gear));
      set('mspeed', lastText.speed);
      set('mgear', lastText.gear);
      el.mdrs.className = c.drs ? 'open' : P.drsAvail ? 'ready' : '';
      el.mers.style.width = `${c.ers * 100}%`;
      const f = (c.rpm - 5500) / (CAR.rpmMax - 5500);
      leds.forEach((l, k) => { l.className = f > k / 15 ? (k < 5 ? 'g' : k < 10 ? 'r' : 'b') : ''; });
      el.pthr.style.height = `${c.throttle * 100}%`;
      el.pbrake.style.height = `${c.brake * 100}%`;
      document.body.classList.toggle('cue', !!P.cue && R.phase !== 'fini');
      el.drs.className = c.drs ? 'open' : P.drsAvail ? 'ready' : '';
      el.btc.className = c.tc ? 'on' : '';
      el.babs.className = c.abs ? 'on' : '';
      el.bbox.className = P.box || P.pitAuto ? 'on' : '';
      el.bpit.className = P.inPit ? 'on' : '';
      set('fuelv', `${c.fuel.toFixed(1)} kg`);
      el.ersbar.style.width = `${c.ers * 100}%`;
      el.ers.classList.toggle('boost', c.boost);

      // pneus
      for (let k = 0; k < 4; k++) el['w' + k].style.background = tyreColor(c.temp[k], c.wear[k]);
      set('compL', c.compound);
      el.compL.style.borderColor = COMPOUNDS[c.compound].couleur;
      set('wearP', `${Math.round(P.wear * 100)} %`);
      set('tempP', `${Math.round((c.temp[0] + c.temp[1] + c.temp[2] + c.temp[3]) / 4)} °C`);
      set('nextC', P.next !== c.compound || P.inPit || P.box ? `Arrêt : ${COMPOUNDS[P.next].nom}` : '');

      // dégâts
      const D = c.dmg, notes = [], short = document.body.classList.contains('touching');
      if (D.fw > 0.05) notes.push(`${short ? 'Aileron AV' : 'Aileron avant'} ${Math.round(D.fw * 100)} %`);
      if (D.rw > 0.05) notes.push(`${short ? 'Aileron AR' : 'Aileron arrière'} ${Math.round(D.rw * 100)} %`);
      if (Math.abs(D.susp) > 0.05) notes.push(`${short ? 'Susp.' : 'Suspension'} ${Math.round(Math.abs(D.susp) * 100)} %`);
      if (D.punct >= 0) notes.push('Crevaison');
      if (D.engine > 0.05) notes.push(`Moteur ${Math.round(D.engine * 100)} %`);
      set('dmg', notes.join(' · '));
      set('mdmg', notes.join(' · '));
      el.mdmg.hidden = !notes.length;
      el.dmg.hidden = !notes.length;

      towerT -= dt;
      if (towerT <= 0) { towerT = 0.25; if (R.mode !== 'essais') drawTower(R); }
      drawMap(R);
    },
  };
}
