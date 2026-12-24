// Construit l'installateur de Waver pour Windows avec electron-builder (NSIS, le format standard des applis
// Electron : Discord, VS Code…). Bien moins de fausses alertes antivirus que l'ancien lanceur maison.
//
//   node scripts/build-setup.mjs        (ou « Construire Waver.cmd »)
//
// Produit dans release/ :
//   Waver-Setup.exe   l'installateur (par utilisateur, dans %LOCALAPPDATA%\Programs\Waver, sans droits admin)
//   version.json    à publier avec Waver-Setup.exe : c'est lui que les Waver installés lisent (src/main/updater.js)
//
// Sécurité :
//   - code visible par tous (voir LICENSE) : src/ est embarqué tel quel.
//   - version.json est signé (Ed25519) avec la clé privée de scripts/release-key.mjs, gardée hors du projet :
//     les Waver installés refusent toute mise à jour qu'elle ne signe pas.
//   - fusibles d'Electron (package.json → build.electronFuses) : app.asar vérifié au démarrage (un app.asar
//     modifié empêche Waver de se lancer), pas de mode Node ni de --inspect, cookies chiffrés.
//   - signature Windows (Authenticode) : avec un certificat de signature de code, electron-builder signe
//     Waver-Setup.exe et Waver.exe tout seul. Définir avant la construction :
//       $env:CSC_LINK = 'C:\chemin\certificat.pfx'; $env:CSC_KEY_PASSWORD = '…'
//     Sans certificat, Windows SmartScreen affiche « éditeur inconnu ».
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadPrivateKey, publicPem, writePublicKey, KEY_FILE } from './release-key.mjs';
import { signManifest, verifyManifest } from '../src/main/update-signature.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RELEASE = path.join(ROOT, 'release');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) { console.error(`\n✗ échec : ${cmd} ${args.join(' ')}`); process.exit(r.status || 1); }
};

console.log(`Waver ${pkg.version} — construction de l'installateur (NSIS)\n`);

// Clé de signature des mises à jour : sans elle, les Waver installés refuseraient cette version
const signingKey = loadPrivateKey();
if (!signingKey) {
  console.error(`✗ Clé de signature introuvable (${KEY_FILE}).\n  Crée-la avec : node scripts/release-key.mjs (une seule fois, puis sauvegarde-la).`);
  process.exit(1);
}
const shipped = fs.readFileSync(path.join(ROOT, 'src', 'main', 'update-key.js'), 'utf8');
if (!shipped.includes(publicPem(signingKey))) {
  // clé publique de l'appli différente de la clé privée : on la remet d'accord avant de construire
  writePublicKey(signingKey);
  console.log('▸ Clé publique des mises à jour mise à jour (src/main/update-key.js)');
}

console.log('▸ Vérification du code');
run('node', ['scripts/check-syntax.mjs']);
run('node', ['scripts/check-i18n.mjs']);

if (!fs.existsSync(path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'))) {
  console.log('\n▸ Installation des dépendances (npm install)');
  run('npm', ['install', '--no-audit', '--no-fund']);
  run('npx', ['install-electron', '--no']); // depuis Electron 42, npm install ne télécharge plus electron.exe
}

// identifiant de cette construction : écrit dans l'appli (build.json) et dans release\version.json
const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
const buildId = `${pkg.version.replace(/[^A-Za-z0-9._-]/g, '-')}-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
const buildJson = path.join(ROOT, 'build.json');
fs.writeFileSync(buildJson, JSON.stringify({ build: buildId }, null, 2));

// les anciens fichiers de release/ (lanceur maison) ne doivent pas être publiés par erreur
for (const f of ['Waver-Setup.exe', 'WaverSetup.exe', 'Waver.exe', 'version.json', 'latest.yml', 'Waver-Setup.exe.blockmap', 'builder-debug.yml', 'builder-effective-config.yaml']) {
  fs.rmSync(path.join(RELEASE, f), { force: true });
}

console.log('\n▸ electron-builder');
if (!process.env.CSC_LINK && !process.env.WIN_CSC_LINK) console.log('  (sans certificat Authenticode : Waver-Setup.exe ne sera pas signé, voir l\'en-tête de ce script)');
try {
  run('npx', ['electron-builder', '--win', 'nsis', '--x64', '--publish', 'never']);
} finally {
  fs.rmSync(buildJson, { force: true });
}

const setup = path.join(RELEASE, 'Waver-Setup.exe');
if (!fs.existsSync(setup)) { console.error('✗ release\\Waver-Setup.exe introuvable'); process.exit(1); }

// ménage : seuls Waver-Setup.exe et version.json sont à publier
for (const f of ['latest.yml', 'Waver-Setup.exe.blockmap', 'builder-debug.yml', 'builder-effective-config.yaml']) fs.rmSync(path.join(RELEASE, f), { force: true });
fs.rmSync(path.join(RELEASE, 'win-unpacked'), { recursive: true, force: true });

const bytes = fs.readFileSync(setup);
const manifest = {
  version: pkg.version, build: buildId, date: d.toISOString(),
  url: 'Waver-Setup.exe', size: bytes.length,
  sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
};
// signature Ed25519 : les Waver installés refusent un version.json qu'elle ne couvre pas
manifest.sig = signManifest(manifest, signingKey);
if (!verifyManifest(manifest, publicPem(signingKey))) { console.error('✗ signature de version.json invalide'); process.exit(1); }
fs.writeFileSync(path.join(RELEASE, 'version.json'), JSON.stringify(manifest, null, 2));

console.log(`\n✓ Terminé (${(bytes.length / 1048576).toFixed(0)} Mo, version ${buildId}) :`);
console.log('  release\\Waver-Setup.exe  l\'installateur');
console.log(`                         SHA-256 ${manifest.sha256} (à mettre dans les notes de version)`);
console.log(`  release\\version.json   à publier avec Waver-Setup.exe${pkg.waver?.updateUrl ? ` (${pkg.waver.updateUrl})` : ''}`);
// la mise à jour auto lit « releases/latest/download/version.json » : un nom changé ou un fichier oublié = 404
console.log(`\n  Publier sur GitHub : nouvelle release (tag v${pkg.version}), y joindre les DEUX fichiers SANS les renommer`);
console.log('  (Waver-Setup.exe et version.json), puis cocher « Set as the latest release ».');
