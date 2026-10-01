// Constantes du jeu : voiture, pneus, écuries, pilotes. Aucune dépendance.

export const G = 9.81;
export const RHO = 1.2; // densité de l'air (kg/m³)

export const CAR = {
  mass: 800,          // kg, sans carburant
  L: 3.6,             // empattement (m)
  a: 1.95,            // centre de gravité → essieu avant
  b: 1.65,            // centre de gravité → essieu arrière
  h: 0.24,            // hauteur du centre de gravité
  Iz: 1150,           // inertie en lacet
  cdA: 1.32,          // traînée
  cdADrs: 1.02,       // traînée aileron ouvert
  clA: 4.3,           // appui
  clADrs: 3.85,
  aeroF: 0.40,        // part de l'appui sur l'avant
  muR: 1.18,          // pneus arrière plus larges : voiture sous-vireuse, donc stable
  power: 735000,      // W (~1000 ch)
  boost: 60000,       // W de surpuissance ERS à la demande
  brakeMax: 52000,    // N
  brakeBias: 0.62,    // répartition vers l'avant
  maxSteer: 0.34,     // braquage maxi des roues (rad)
  steerMargin: 0.115, // marge d'angle de dérive ajoutée à la limite de braquage
  B: 20, C: 1.3,      // Pacejka simplifié : pic vers 7,5°, glisse progressive
  gearV: [105, 140, 175, 210, 245, 280, 315, 362].map(k => k / 3.6), // vitesse au régime maxi
  rpmMax: 12000,
  rpmShift: 11700,
  rpmDown: 10800,
  roll: 0.012,
};

// Usure de base par mètre pour un pneu tendre (≈ 10 tours de durée de vie)
// Part de l'appui réellement exploitable en virage (l'avant sature en premier)
export const AERO_EFF = Math.min(1, CAR.aeroF * CAR.L / CAR.b);

export const WEAR_BASE = 2.4e-5;

export const COMPOUNDS = {
  S: { nom: 'Tendre', mu: 1.80, usure: 1.0, couleur: '#e8002d' },
  M: { nom: 'Médium', mu: 1.74, usure: 0.55, couleur: '#ffd12e' },
  H: { nom: 'Dur', mu: 1.69, usure: 0.33, couleur: '#f2f2f2' },
};

// Adhérence restante en fonction de l'usure (0 = neuf, 1 = mort)
export function gripWear(w) {
  const c = Math.max(0, (w - 0.7) / 0.3);
  return 1 - 0.08 * w - 0.3 * c * c;
}

// Adhérence utilisée par l'IA selon la difficulté (part de l'adhérence théorique)
export const DIFFS = [
  { nom: 'Facile', mu: 0.70, pf: 0.90 },
  { nom: 'Moyen', mu: 0.78, pf: 0.94 },
  { nom: 'Difficile', mu: 0.86, pf: 0.97 },
  { nom: 'Expert', mu: 0.93, pf: 1.0 },
];

// Écuries fictives, de la plus rapide à la plus lente
export const TEAMS = [
  { nom: 'Scuderia Corvo', c1: '#d2001f', c2: '#f4d000' },
  { nom: 'Argent Motorsport', c1: '#b8c0c4', c2: '#00d2be' },
  { nom: 'Taurus Racing', c1: '#1b2a6b', c2: '#ffcc00' },
  { nom: 'Papaye GP', c1: '#ff8200', c2: '#1d1d1d' },
  { nom: 'Émeraude Racing', c1: '#0b6e4f', c2: '#d8ff3e' },
  { nom: 'Alpes Bleu', c1: '#1f6fe0', c2: '#ff5fa2' },
  { nom: 'Atlantic GP', c1: '#0a3d91', c2: '#7fd0ff' },
  { nom: 'Granite F1', c1: '#e9e9e9', c2: '#d2001f' },
  { nom: 'Violette Sport', c1: '#6b2fd6', c2: '#f0f0f0' },
  { nom: 'Sable Noir', c1: '#1c1c1c', c2: '#c8a24a' },
];

// Deux pilotes par écurie, dans l'ordre des écuries
export const DRIVERS = [
  ['L. Moreau', 'MOR'], ['K. Vasquez', 'VAS'],
  ['T. Lindqvist', 'LIN'], ['A. Okafor', 'OKA'],
  ['J. Hartmann', 'HAR'], ['M. Rossetti', 'ROS'],
  ['S. Tanaka', 'TAN'], ['D. Kowalski', 'KOW'],
  ['P. Delcourt', 'DEL'], ['N. Fischer', 'FIS'],
  ['R. Almeida', 'ALM'], ['E. Novak', 'NOV'],
  ['C. Bellini', 'BEL'], ['H. Sorensen', 'SOR'],
  ['V. Dragan', 'DRA'], ['O. Mercier', 'MER'],
  ['G. Whitfield', 'WHI'], ['I. Castellano', 'CAS'],
  ['B. Janssens', 'JAN'], ['Y. Amrani', 'AMR'],
];

// Barème du championnat (10 premiers) ; +1 pour le meilleur tour s'il est dans les points
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
