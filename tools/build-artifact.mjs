// Prépare la page publiée comme Artifact claude.ai : même contenu que index.html, sans l'enveloppe
// <html>/<head>/<body> (ajoutée à la publication). Les fichiers css/ et js/ sont publiés à côté.
// Usage : node tools/build-artifact.mjs <fichier de sortie>
import { readFileSync, writeFileSync } from 'node:fs';
const src = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const head = src.slice(src.indexOf('<head>') + 6, src.indexOf('</head>'))
  .replace(/<meta charset[^>]*>\s*/, '').replace(/<meta name="viewport"[^>]*>\s*/, '');
const body = src.slice(src.indexOf('<body>') + 6, src.indexOf('</body>'));
writeFileSync(process.argv[2], head.trim() + '\n' + body.trim() + '\n');
console.log('page écrite :', process.argv[2]);
