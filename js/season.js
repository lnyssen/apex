// Championnat : calendrier, qualifications puis course à chaque manche, points et classements.

import { POINTS, DRIVERS, TEAMS } from './config.js';
import { CIRCUITS } from './circuits.js';

// Saison courte : dix Grands Prix emblématiques
const SHORT = ['bh-2002', 'mc-1929', 'ca-1978', 'at-1969', 'gb-1948', 'be-1925', 'nl-1948', 'it-1922', 'us-2012', 'br-1940'];

// opts : { team, code, diff, laps, full }
export function newSeason(opts) {
  const ids = opts.full ? CIRCUITS.map(c => c.id) : SHORT;
  return {
    v: 1, team: opts.team, code: opts.code, diff: opts.diff, laps: opts.laps,
    calendar: ids, round: 0, stage: 'qualif', grid: null,
    pts: {}, wins: {}, podiums: {}, history: [],
  };
}

export const circuitOf = (S) => CIRCUITS.find(c => c.id === S.calendar[S.round]);
export const finished = (S) => S.round >= S.calendar.length;

// Les 20 pilotes de la saison : le joueur (id 0) prend le premier baquet de son écurie
export function drivers(S) {
  const list = [{ id: 0, nom: 'Vous', code: S.code, team: S.team, isPlayer: true }];
  DRIVERS.forEach(([nom, code], k) => {
    if (k !== S.team * 2) list.push({ id: k + 1, nom, code, team: Math.floor(k / 2), isPlayer: false });
  });
  return list;
}

// Après les qualifications : la grille de la course
export function setGrid(S, rows) {
  S.grid = rows.map(r => r.id);
  S.stage = 'course';
}

// Après la course : points (+1 pour le meilleur tour s'il est dans les dix), manche suivante
export function addRace(S, rows) {
  const gained = {};
  rows.forEach(r => {
    let p = r.pos <= 10 && !r.dnf ? POINTS[r.pos - 1] : 0;
    if (r.fastest && r.pos <= 10) p += 1;
    gained[r.id] = p;
    S.pts[r.id] = (S.pts[r.id] || 0) + p;
    if (r.pos === 1) S.wins[r.id] = (S.wins[r.id] || 0) + 1;
    if (r.pos <= 3) S.podiums[r.id] = (S.podiums[r.id] || 0) + 1;
  });
  S.history.push({ id: S.calendar[S.round], podium: rows.slice(0, 3).map(r => r.id), me: rows.find(r => r.isPlayer)?.pos });
  S.round++;
  S.stage = 'qualif';
  S.grid = null;
  return gained;
}

// Classement des pilotes (égalité départagée au nombre de victoires)
export function driverStandings(S) {
  return drivers(S).map(d => ({ ...d, pts: S.pts[d.id] || 0, wins: S.wins[d.id] || 0, podiums: S.podiums[d.id] || 0 }))
    .sort((a, b) => b.pts - a.pts || b.wins - a.wins || a.id - b.id)
    .map((d, k) => ({ ...d, pos: k + 1 }));
}

export function teamStandings(S) {
  const t = TEAMS.map((tm, k) => ({ team: k, nom: tm.nom, pts: 0 }));
  for (const d of drivers(S)) t[d.team].pts += S.pts[d.id] || 0;
  return t.sort((a, b) => b.pts - a.pts).map((r, k) => ({ ...r, pos: k + 1 }));
}
