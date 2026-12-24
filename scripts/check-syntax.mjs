// Vérifie la syntaxe de tous les fichiers JavaScript du projet (node --check).
import { readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { spawnSync } from 'node:child_process';

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (['.js', '.mjs', '.cjs'].includes(extname(p))) files.push(p);
  }
})('src');

let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  if (r.status !== 0) { failed++; console.error(`✗ ${f}\n${r.stderr}`); }
}
console.log(failed ? `${failed} fichier(s) en erreur sur ${files.length}` : `${files.length} fichiers OK`);
process.exit(failed ? 1 : 0);
