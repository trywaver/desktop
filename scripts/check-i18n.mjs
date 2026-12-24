// Vérifie les traductions : chaque texte français passé à tr(), tIn(), plural() ou écrit dans index.html doit
// exister dans src/renderer/i18n/en.js et ru.js, avec les mêmes variables {…} et le bon nombre de formes de
// pluriel (2 en anglais, 3 en russe).
//   node scripts/check-i18n.mjs            résumé + erreurs
//   node scripts/check-i18n.mjs --missing  liste aussi les textes à traduire
//   node scripts/check-i18n.mjs --list     liste toutes les clés et les fichiers qui les utilisent
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const R = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer');
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) { if (f !== 'i18n' && f !== 'assets') walk(p); } else if (p.endsWith('.js')) files.push(p);
  }
})(R);

const keys = new Map(); // clé → fichiers
const add = (k, f) => { if (!keys.has(k)) keys.set(k, new Set()); keys.get(k).add(path.relative(R, f).replaceAll('\\', '/')); };
// un littéral JS : '…' | "…" | `…` (sans ${})
const LIT = String.raw`'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|` + '`' + String.raw`((?:\\.|[^` + '`' + String.raw`\\$])*)` + '`';
const unq = (m, o) => (m[o] ?? m[o + 1] ?? m[o + 2]).replace(/\\(.)/g, '$1');
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(new RegExp(String.raw`\btr\(\s*(?:${LIT})`, 'g'))) add(unq(m, 1), f);
  for (const m of src.matchAll(new RegExp(String.raw`\btIn\([^,]+,\s*(?:${LIT})`, 'g'))) add(unq(m, 1), f);
  for (const m of src.matchAll(new RegExp(String.raw`\bplural(?:Word)?\([^,]+,\s*(?:${LIT})\s*,\s*(?:${LIT})`, 'g'))) add(`${unq(m, 1)}|${unq(m, 4)}`, f);
}
// textes dynamiques : noms des préréglages d'égaliseur (engine/eq.js), traduits à l'affichage
for (const k of ['Plat', 'Basses+', 'Rap / Hip-hop', 'Drill / Trap', 'R&B', 'Pop', 'Rock', 'Électro', 'Voix', 'Acoustique', 'Soirée', 'Casque — clarté', 'Graves réduits', 'Manuel']) add(k, 'engine/eq.js');
// noms des thèmes (state/settings.js), traduits à l'affichage
for (const k of ['Béton', 'Blanc']) add(k, 'state/settings.js');
// index.html, mini.html : attributs et textes (traduits au démarrage par translateStatic)
for (const page of ['index.html', 'mini.html']) {
  const html = fs.readFileSync(path.join(R, page), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<head>[\s\S]*?<\/head>/, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of html.matchAll(/\s(?:title|data-tip|aria-label|placeholder)="([^"]+)"/g)) add(m[1], page);
  for (const m of html.matchAll(/>([^<>]+)</g)) {
    const s = m[1].trim();
    if (s && /[A-Za-zÀ-ÿ]{2}/.test(s) && !/^(Waver|Ctrl K|0:00)$/.test(s)) add(s, page);
  }
}

const load = async (l) => (await import(pathToFileURL(path.join(R, 'i18n', `${l}.js`)).href)).default;
let bad = 0;
for (const l of ['en', 'ru']) {
  const d = await load(l);
  const missing = [...keys.keys()].filter((k) => !(k in d));
  const unused = Object.keys(d).filter((k) => !keys.has(k));
  const vars = [...keys.keys()].filter((k) => k in d && !k.includes('|')).filter((k) => {
    const a = (k.match(/\{\w+\}/g) || []).sort().join(), b = (String(d[k]).match(/\{\w+\}/g) || []).sort().join();
    return a !== b;
  });
  const forms = [...keys.keys()].filter((k) => k.split('|').length === 2 && !k.includes(' | ') && k in d && String(d[k]).split('|').length !== (l === 'ru' ? 3 : 2));
  console.log(`${l} : ${keys.size} clés, ${missing.length} manquantes, ${unused.length} inutilisées, ${vars.length} variables différentes, ${forms.length} pluriels mal formés`);
  if (process.argv.includes('--missing') || process.env.CI) for (const k of missing) console.log('  - ' + JSON.stringify(k));
  for (const k of unused) console.log('  ? ' + JSON.stringify(k));
  for (const k of vars) console.log('  ≠ ' + JSON.stringify(k) + ' → ' + JSON.stringify(d[k]));
  for (const k of forms) console.log('  # ' + JSON.stringify(k) + ' → ' + JSON.stringify(d[k]));
  bad += missing.length + vars.length + forms.length;
}
if (process.argv.includes('--list')) for (const [k, f] of keys) console.log(JSON.stringify(k) + '  ← ' + [...f].join(', '));
process.exit(bad ? 1 : 0);
