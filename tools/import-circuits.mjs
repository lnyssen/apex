// Convertit les tracés GeoJSON du dépôt bacinger/f1-circuits (licence MIT) en js/circuits.js.
// Usage : node tools/import-circuits.mjs <dossier contenant les fichiers .geojson>
// Le premier point de chaque tracé est la ligne de départ, les points suivent le sens de course.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('Usage : node tools/import-circuits.mjs <dossier geojson>'); process.exit(1); }

// Calendrier, noms, dénivelé approximatif ([part du tour, altitude relative en m]),
// murs : rails au ras de la piste ; ville : décor urbain ; air : densité relative de l'air.
const META = [
  { id: 'bh-2002', gp: 'Bahreïn', nom: 'Sakhir', tours: 57, elev: [[0, 0], [0.1, -3], [0.3, 5], [0.5, 10], [0.7, 3], [0.85, -2]] },
  { id: 'au-1953', gp: 'Australie', nom: 'Albert Park', tours: 58, elev: [[0, 0], [0.5, 2]] },
  { id: 'it-1953', gp: 'Émilie-Romagne', nom: 'Imola', tours: 63, elev: [[0, 0], [0.1, -3], [0.2, -5], [0.3, -8], [0.42, 12], [0.55, -2], [0.66, 18], [0.85, -2]] },
  { id: 'mc-1929', gp: 'Monaco', nom: 'Monte-Carlo', tours: 78, murs: true, ville: true, hw: 5.5, elev: [[0, 0], [0.08, 2], [0.14, 20], [0.22, 40], [0.27, 30], [0.33, 18], [0.4, 5], [0.5, 2], [0.6, 0], [0.8, 0], [0.95, 0]] },
  { id: 'ca-1978', gp: 'Canada', nom: 'Gilles-Villeneuve', tours: 70, murs: true, elev: [[0, 0], [0.5, 2]] },
  { id: 'es-1991', gp: 'Espagne', nom: 'Barcelone-Catalogne', tours: 66, elev: [[0, 0], [0.1, -6], [0.2, 8], [0.3, 16], [0.4, 2], [0.5, 22], [0.6, 10], [0.75, 0], [0.9, -3]] },
  { id: 'at-1969', gp: 'Autriche', nom: 'Red Bull Ring', tours: 71, elev: [[0, 0], [0.12, 20], [0.25, 45], [0.4, 30], [0.55, 10], [0.7, 0], [0.85, -8]] },
  { id: 'gb-1948', gp: 'Grande-Bretagne', nom: 'Silverstone', tours: 52, elev: [[0, 0], [0.3, 4], [0.6, 8], [0.8, 3]] },
  { id: 'hu-1986', gp: 'Hongrie', nom: 'Hungaroring', tours: 70, elev: [[0, 0], [0.08, -10], [0.2, -18], [0.3, -5], [0.4, 8], [0.55, 12], [0.7, 5], [0.85, -2]] },
  { id: 'be-1925', gp: 'Belgique', nom: 'Spa-Francorchamps', tours: 44, elev: [[0, 0], [0.03, 2], [0.09, -18], [0.12, 12], [0.27, 38], [0.32, 30], [0.4, 5], [0.52, -25], [0.62, -38], [0.7, -55], [0.84, -30], [0.95, -8]] },
  { id: 'nl-1948', gp: 'Pays-Bas', nom: 'Zandvoort', tours: 72, elev: [[0, 0], [0.1, 2], [0.25, 8], [0.35, 12], [0.5, 4], [0.65, 8], [0.8, 2]] },
  { id: 'it-1922', gp: 'Italie', nom: 'Monza', tours: 53, elev: [[0, 0], [0.5, 3]] },
  { id: 'us-2012', gp: 'États-Unis', nom: 'Circuit des Amériques', tours: 56, elev: [[0, 0], [0.04, 28], [0.1, 20], [0.2, 12], [0.35, 5], [0.5, 0], [0.65, -3], [0.8, 0], [0.92, -2]] },
  { id: 'mx-1962', gp: 'Mexique', nom: 'Hermanos Rodríguez', tours: 71, air: 0.78, elev: [[0, 0], [0.5, 3]] },
  { id: 'br-1940', gp: 'Brésil', nom: 'Interlagos', tours: 71, elev: [[0, 0], [0.06, -12], [0.12, -22], [0.25, -35], [0.4, -25], [0.5, -12], [0.6, -15], [0.7, -28], [0.78, -32], [0.9, -15]] },
  { id: 'ae-2009', gp: 'Abu Dhabi', nom: 'Yas Marina', tours: 58, elev: [[0, 0], [0.5, 1]] },
];

const out = META.map(m => {
  const gj = JSON.parse(readFileSync(join(dir, `${m.id}.geojson`), 'utf8'));
  const f = gj.features[0];
  let c = f.geometry.coordinates;
  if (c[0][0] === c.at(-1)[0] && c[0][1] === c.at(-1)[1]) c = c.slice(0, -1);
  const [lon0, lat0] = c[0], k = Math.cos(lat0 * Math.PI / 180);
  // x vers l'est, z vers le sud, en mètres
  const pts = c.flatMap(([lo, la]) => [Math.round((lo - lon0) * k * 111320 * 10) / 10, Math.round(-(la - lat0) * 110540 * 10) / 10]);
  return { ...m, officiel: f.properties.length, pts };
});

const src = `// Tracés réels des circuits de F1, en mètres (x vers l'est, z vers le sud).
// Source : github.com/bacinger/f1-circuits, licence MIT, © 2020 Tomislav Bacinger.
// Généré par tools/import-circuits.mjs — ne pas modifier à la main.
// Le dénivelé est une approximation : [part du tour, altitude relative en m].

export const CIRCUITS = [
${out.map(o => `  ${JSON.stringify(o)},`).join('\n')}
];
`;
writeFileSync(new URL('../js/circuits.js', import.meta.url), src);
console.log(`${out.length} circuits écrits, ${(src.length / 1024).toFixed(0)} Ko`);
