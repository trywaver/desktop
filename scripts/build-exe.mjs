// Construit Waver pour Windows, sans installation de quoi que ce soit :
//   release/Waver-Setup.exe   l'installateur, à donner à tout le monde (menu Démarrer, Bureau, désinstallation)
//   release/Waver.exe        Waver en un seul fichier, sans installation (version portable)
//
//   Construire Waver.cmd                      (double-clic, à la racine du projet)
//   node scripts/build-exe.mjs [--electron <dossier>]
//
// Waver.exe = un petit lanceur (scripts/launcher/WaverLauncher.cs, icône Waver) + tout Waver compressé à sa fin
// (moteur Electron et application). À la première ouverture d'une nouvelle version, le lanceur décompresse
// Waver une fois dans %LOCALAPPDATA%\Waver\moteur\<version>, puis le démarre directement les fois suivantes.
// Le lanceur est compilé avec le csc.exe du .NET Framework livré avec Windows : rien à installer. Le moteur
// Electron reçoit aussi l'icône Waver (scripts/launcher/WaverIcon.cs), visible dans le Gestionnaire des tâches.
//
// Pas besoin de npm : il suffit d'un « runtime » Electron (le dossier qui contient electron.exe ou Waver.exe),
// cherché dans cet ordre :
//   1. --electron <dossier>                 (par ex. un Waver déjà décompressé)
//   2. node_modules/electron/dist           (après « npm install »)
//   3. %LOCALAPPDATA%\waver-build\electron   (copie gardée lors d'une construction précédente)
//   4. %LOCALAPPDATA%\Waver\moteur\<version> (le Waver décompressé par Waver.exe sur ce PC)
//   5. sinon « npm install » est lancé automatiquement si npm est disponible
// Les modules de production (music-metadata…) viennent de node_modules s'il existe, sinon du runtime
// donné, sinon de la copie gardée. Pour un installateur signé : npm run dist:win.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const LOCAL = process.env.LOCALAPPDATA || path.join(ROOT, '.cache');
const CACHE = path.join(LOCAL, 'waver-build');
const STAGE = path.join(CACHE, 'assemblage');
const ENGINES = path.join(LOCAL, 'Waver', 'moteur');
const RELEASE = path.join(ROOT, 'release');
const OUT = path.join(RELEASE, 'Waver.exe');
const LEGACY = path.join(RELEASE, 'Waver-win-x64'); // ancien format : un dossier de ~20 fichiers
const LAUNCHER_SRC = path.join(ROOT, 'scripts', 'launcher', 'WaverLauncher.cs');
const SETUP_SRC = path.join(ROOT, 'scripts', 'launcher', 'WaverSetup.cs');
const PACK_SRC = path.join(ROOT, 'scripts', 'launcher', 'WaverPack.cs');
const SETUP_OUT = path.join(RELEASE, 'Waver-Setup.exe');
const ICON_TOOL_SRC = path.join(ROOT, 'scripts', 'launcher', 'WaverIcon.cs');
const ICON = path.join(ROOT, 'assets', 'icon.ico');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

const step = (msg) => console.log(`\n▸ ${msg}`);
const fail = (msg) => { console.error(`\n✗ ${msg}`); process.exit(1); };
const exists = (p) => fs.existsSync(p);
const rm = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });
const exeIn = (dir) => ['Waver.exe', 'electron.exe'].map((n) => path.join(dir, n)).find(exists);
const mb = (n) => `${Math.round(n / 1048576)} Mo`;
const hasApp = (dir) => exists(path.join(dir, 'resources', 'app', 'node_modules'));

// Copie d'un runtime Electron sans l'application qu'il contient éventuellement
const SKIP_RESOURCES = new Set(['app', 'app.asar', 'app.asar.unpacked', 'default_app.asar']);
// Traductions de Chromium (menus contextuels, dialogues) : les langues de Waver (français, anglais, russe).
// Les ~55 autres langues pèsent 44 Mo pour rien.
const KEEP_LOCALES = /^(fr|en-US|en-GB|ru)\.pak$/;
function copyRuntime(from, to, { trimLocales = false } = {}) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (/^unins|^uninstall|^\.pret$/i.test(e.name)) continue; // désinstalleur, marque du lanceur
    const src = path.join(from, e.name);
    if (trimLocales && e.isDirectory() && e.name === 'locales') {
      fs.mkdirSync(path.join(to, 'locales'), { recursive: true });
      for (const l of fs.readdirSync(src)) if (KEEP_LOCALES.test(l)) fs.copyFileSync(path.join(src, l), path.join(to, 'locales', l));
    } else if (e.isDirectory() && e.name === 'resources') {
      fs.mkdirSync(path.join(to, 'resources'), { recursive: true });
      for (const r of fs.readdirSync(src)) {
        if (!SKIP_RESOURCES.has(r)) fs.cpSync(path.join(src, r), path.join(to, 'resources', r), { recursive: true });
      }
    } else {
      const name = e.name === 'electron.exe' ? 'Waver.exe' : e.name;
      fs.cpSync(src, path.join(to, name), { recursive: true });
    }
  }
}

// Waver décompressé le plus récent sur ce PC (%LOCALAPPDATA%\Waver\moteur\<version>)
function latestEngine() {
  try {
    return fs.readdirSync(ENGINES)
      .map((n) => path.join(ENGINES, n))
      .filter((d) => exists(path.join(d, '.pret')) && exeIn(d) && hasApp(d))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || null;
  } catch { return null; }
}

// Modules de production : les dépendances de package.json et les leurs (pas electron ni electron-builder)
function prodModules(nm) {
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name) || !exists(path.join(nm, name, 'package.json'))) return;
    seen.add(name);
    const p = JSON.parse(fs.readFileSync(path.join(nm, name, 'package.json'), 'utf8'));
    for (const d of Object.keys({ ...p.dependencies, ...p.optionalDependencies })) visit(d);
  };
  Object.keys(pkg.dependencies || {}).forEach(visit);
  return [...seen];
}
const hasDeps = (nm) => Object.keys(pkg.dependencies || {}).every((d) => exists(path.join(nm, d, 'package.json')));

// Dernier recours : installe Electron et les modules avec npm (Node.js est là, mais « npm install » n'a jamais été lancé)
function npmInstall() {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  if (spawnSync(npm, ['--version'], { shell: true, stdio: 'ignore' }).status !== 0) return false;
  step('Installation d\'Electron et des modules (npm install, une seule fois, quelques minutes)');
  const r = spawnSync(npm, ['install', '--no-audit', '--no-fund'], { cwd: ROOT, shell: true, stdio: 'inherit' });
  // depuis Electron 42, npm install ne télécharge plus electron.exe
  if (r.status === 0) spawnSync('npx', ['install-electron', '--no'], { cwd: ROOT, shell: true, stdio: 'inherit' });
  return r.status === 0 && !!exeIn(path.join(ROOT, 'node_modules', 'electron', 'dist'));
}

// Compilateur C# du .NET Framework 4 (présent sur tout Windows 10 / 11)
const WINDIR = process.env.SystemRoot || 'C:\\Windows';
const CSC = ['Framework64', 'Framework'].map((f) => path.join(WINDIR, 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe')).find(exists);

// Lanceur (Waver.exe) ou installateur (Waver-Setup.exe) : le programme C#, avant qu'on y colle le paquet
function buildStub(src, out, { resources = [] } = {}) {
  const num = `${(pkg.version.match(/^\d+\.\d+\.\d+/) || ['0.0.0'])[0]}.0`;
  const info = path.join(CACHE, 'launcher-info.cs');
  fs.writeFileSync(info, [
    '[assembly: System.Reflection.AssemblyTitle("Waver")]',
    '[assembly: System.Reflection.AssemblyProduct("Waver")]',
    '[assembly: System.Reflection.AssemblyDescription("Waver — lecteur de musique")]',
    `[assembly: System.Reflection.AssemblyVersion("${num}")]`,
    `[assembly: System.Reflection.AssemblyFileVersion("${num}")]`,
    `[assembly: System.Reflection.AssemblyInformationalVersion("${pkg.version.replace(/[^\w.+-]/g, '')}")]`,
    '',
  ].join('\n'));
  const r = spawnSync(CSC, ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001', `/win32icon:${ICON}`,
    ...resources.map((x) => `/resource:${x}`),
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', `/out:${out}`, src, PACK_SRC, info], { encoding: 'utf8' });
  if (r.status !== 0 || !exists(out)) fail(`${path.basename(src)} ne compile pas :\n${r.stdout || ''}${r.stderr || ''}`);
}

// Icône Waver sur le moteur Electron (Gestionnaire des tâches, Explorateur) : outil WaverIcon.cs
function setEngineIcon(exe) {
  const tool = path.join(CACHE, 'waver-icon.exe');
  const c = spawnSync(CSC, ['/nologo', '/target:exe', '/optimize+', '/codepage:65001', `/out:${tool}`, ICON_TOOL_SRC], { encoding: 'utf8' });
  if (c.status !== 0 || !exists(tool)) fail(`L'outil d'icône ne compile pas :\n${c.stdout || ''}${c.stderr || ''}`);
  const r = spawnSync(tool, [exe, ICON], { encoding: 'utf8' });
  if (r.status !== 0) fail(`Impossible de poser l'icône Waver sur le moteur :\n${r.stdout || ''}${r.stderr || ''}`);
  console.log(`  ${(r.stdout || '').trim()}`);
}

// Compresse tout le dossier assemblé en un paquet (format lu par WaverPack.cs), collé ensuite à la fin du
// lanceur et de l'installateur : une seule compression pour les deux
function pack(dir, out, id) {
  const files = [];
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const a = path.join(abs, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(a, r); else files.push({ abs: a, rel: r });
    }
  };
  walk(dir, '');
  files.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  const fd = fs.openSync(out, 'w');
  const write = (buf) => { for (let o = 0; o < buf.length;) o += fs.writeSync(fd, buf, o, buf.length - o); };
  let entries = 0, total = 0;
  try {
    for (const f of files) {
      const raw = fs.readFileSync(f.abs);
      let data = zlib.deflateRawSync(raw, { level: 6 }), method = 1;
      if (data.length >= raw.length) { data = raw; method = 0; }
      const name = Buffer.from(f.rel, 'utf8');
      if (name.length > 0xffff) fail(`Chemin trop long : ${f.rel}`);
      const head = Buffer.alloc(2 + name.length + 1 + 16);
      head.writeUInt16LE(name.length, 0);
      name.copy(head, 2);
      head.writeUInt8(method, 2 + name.length);
      head.writeBigInt64LE(BigInt(raw.length), 3 + name.length);
      head.writeBigInt64LE(BigInt(data.length), 11 + name.length);
      write(head);
      write(data);
      entries += head.length + data.length;
      total += raw.length;
    }
    const idBuf = Buffer.from(id, 'utf8');
    const tail = Buffer.alloc(32);
    tail.writeInt32LE(idBuf.length, 0);
    tail.writeInt32LE(files.length, 4);
    tail.writeBigInt64LE(BigInt(total), 8);
    tail.writeBigInt64LE(BigInt(entries), 16);
    tail.write('WAVERPK1', 24, 'ascii');
    write(idBuf);
    write(tail);
  } finally {
    fs.closeSync(fd);
  }
  return { count: files.length, total };
}

// programme + paquet → exe final (écrit à côté puis renommé : jamais d'exe à moitié écrit dans release)
function assemble(stub, payload, out) {
  const tmp = `${out}.tmp`;
  fs.copyFileSync(stub, tmp);
  fs.appendFileSync(tmp, fs.readFileSync(payload));
  try {
    fs.renameSync(tmp, out);
  } catch (e) {
    rm(tmp);
    fail(`Impossible de remplacer release\\${path.basename(out)} (${e.code || e.message}) : ferme-le et réessaie.`);
  }
}

// Supprime un dossier seulement s'il n'est pas utilisé : on le renomme d'abord (impossible si Waver tourne
// depuis ce dossier), ce qui évite de le supprimer à moitié.
function removeIfUnused(dir) {
  if (!exists(dir)) return true;
  const gone = `${dir}.suppr`;
  try { rm(gone); fs.renameSync(dir, gone); } catch { return false; }
  rm(gone);
  return true;
}

console.log(`Waver ${pkg.version} — construction de Waver-Setup.exe et Waver.exe`);
if (args.includes('--zip')) console.log('  (--zip n\'est plus utile : Waver.exe est un seul fichier, déjà compressé, à partager tel quel)');
if (!CSC) fail('csc.exe (.NET Framework 4) introuvable dans Windows\\Microsoft.NET : impossible de créer les exe.');
if (!exists(ICON)) fail(`Icône introuvable : ${ICON}`);

// 1. Vérification de la syntaxe : on ne construit pas une version cassée
step('Vérification du code');
const check = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-syntax.mjs')], {
  cwd: ROOT, stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
if (check.status !== 0) fail('Des fichiers ont des erreurs de syntaxe : corrige-les avant de construire.');

// 2. Runtime Electron
step('Runtime Electron');
const given = opt('--electron') && path.resolve(opt('--electron'));
const cachedRuntime = path.join(CACHE, 'electron');
let runtime = null;
if (given) {
  if (!exeIn(given)) fail(`Aucun electron.exe ni Waver.exe dans ${given}`);
  runtime = given;
} else if (exeIn(path.join(ROOT, 'node_modules', 'electron', 'dist'))) {
  runtime = path.join(ROOT, 'node_modules', 'electron', 'dist');
} else if (exeIn(cachedRuntime)) {
  runtime = cachedRuntime;
} else if (latestEngine()) {
  runtime = latestEngine();
} else if (exeIn(LEGACY) && hasApp(LEGACY)) {
  runtime = LEGACY; // ancien format (dossier release\Waver-win-x64)
} else if (npmInstall()) {
  runtime = path.join(ROOT, 'node_modules', 'electron', 'dist');
} else {
  fail([
    'Aucun runtime Electron trouvé. Au choix :',
    '  • installe Node.js puis lance « npm install » dans le dossier du projet ;',
    '  • ou indique un Waver déjà décompressé : Construire Waver.cmd --electron "C:\\chemin\\vers\\Waver"',
  ].join('\n'));
}
console.log(`  ${runtime}`);

// 3. Modules de production
const nmCandidates = [path.join(ROOT, 'node_modules'), given && path.join(given, 'resources', 'app', 'node_modules'),
  path.join(runtime, 'resources', 'app', 'node_modules'), path.join(CACHE, 'node_modules'),
  latestEngine() && path.join(latestEngine(), 'resources', 'app', 'node_modules'), path.join(LEGACY, 'resources', 'app', 'node_modules')];
const nmSource = nmCandidates.find((nm) => nm && hasDeps(nm));
if (!nmSource) fail(`Modules introuvables (${Object.keys(pkg.dependencies).join(', ')}) : lance « npm install » ou donne --electron.`);
const modules = prodModules(nmSource);

// Garde une copie du runtime et des modules pour les prochaines constructions (sans npm)
// (sauf si ce script tourne justement avec le Waver.exe de cette copie : il est verrouillé)
const runningFromCache = path.resolve(process.execPath).toLowerCase().startsWith(cachedRuntime.toLowerCase() + path.sep);
try {
  if (runtime !== cachedRuntime && !runningFromCache) {
    step(`Copie du runtime pour les prochaines fois (${CACHE})`);
    rm(cachedRuntime);
    copyRuntime(runtime, cachedRuntime);
  }
  if (nmSource !== path.join(CACHE, 'node_modules')) {
    const cacheNm = path.join(CACHE, 'node_modules');
    rm(cacheNm);
    for (const m of modules) fs.cpSync(path.join(nmSource, m), path.join(cacheNm, m), { recursive: true });
  }
} catch (e) {
  console.warn(`  (copie de secours non mise à jour : ${e.code || e.message})`);
}

// 4. Assemblage (hors du dossier release)
// identifiant de cette construction : écrit dans l'appli (build.json) et dans release\version.json,
// c'est lui qui dit à un Waver installé qu'une version plus récente existe (src/main/updater.js)
const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
const buildId = `${pkg.version.replace(/[^A-Za-z0-9._-]/g, '-')}-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;

step('Assemblage');
rm(STAGE);
copyRuntime(runtime, STAGE, { trimLocales: true });
const app = path.join(STAGE, 'resources', 'app');
fs.mkdirSync(app, { recursive: true });
fs.cpSync(path.join(ROOT, 'src'), path.join(app, 'src'), { recursive: true });
fs.cpSync(path.join(ROOT, 'assets'), path.join(app, 'assets'), { recursive: true });
const { name, productName, version, description, main, type, author, dependencies, waver } = pkg;
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name, productName, version, description, main, type, author, dependencies, waver }, null, 2));
fs.writeFileSync(path.join(app, 'build.json'), JSON.stringify({ build: buildId }, null, 2));
for (const m of modules) fs.cpSync(path.join(nmSource, m), path.join(app, 'node_modules', m), { recursive: true });
console.log(`  application + ${modules.length} modules (${modules.join(', ')})`);

// 5. Icône Waver sur le moteur, puis lanceur et installateur (icône Waver aussi)
step('Icône, lanceur et installateur');
setEngineIcon(path.join(STAGE, 'Waver.exe'));
const stub = path.join(CACHE, 'lanceur.exe');
buildStub(LAUNCHER_SRC, stub);
const setupStub = path.join(CACHE, 'installateur.exe');
buildStub(SETUP_SRC, setupStub, { resources: [`${path.join(ROOT, 'assets', 'icon.png')},waver-icon.png`] });
for (const [src, s] of [[LAUNCHER_SRC, stub], [SETUP_SRC, setupStub]]) {
  console.log(`  ${path.relative(ROOT, src)} → ${Math.ceil(fs.statSync(s).size / 1024)} Ko`);
}

// 6. Waver compressé une fois, collé au lanceur (Waver.exe) et à l'installateur (Waver-Setup.exe)
step('Compression');
fs.mkdirSync(RELEASE, { recursive: true });
const payload = path.join(CACHE, 'paquet.bin');
const started = Date.now();
const packed = pack(STAGE, payload, buildId);
assemble(setupStub, payload, SETUP_OUT);
assemble(stub, payload, OUT);
rm(payload);
console.log(`  ${packed.count} fichiers, ${mb(packed.total)} → ${mb(fs.statSync(SETUP_OUT).size)} en ${Math.round((Date.now() - started) / 1000)} s (version ${buildId})`);

// 6 bis. Fichier de mise à jour : à déposer en ligne avec Waver-Setup.exe, au même endroit (src/main/updater.js)
{
  const setupBytes = fs.readFileSync(SETUP_OUT);
  const manifest = {
    version: pkg.version, build: buildId, date: d.toISOString(),
    url: 'Waver-Setup.exe', size: setupBytes.length,
    sha256: crypto.createHash('sha256').update(setupBytes).digest('hex'),
  };
  fs.writeFileSync(path.join(RELEASE, 'version.json'), JSON.stringify(manifest, null, 2));
  const feed = pkg.waver?.updateUrl || '';
  console.log(feed
    ? `  release\\version.json → à déposer avec Waver-Setup.exe pour que ${feed} les trouve`
    : '  release\\version.json écrit (mises à jour auto désactivées : « waver.updateUrl » est vide dans package.json)');
}

// 7. Rangement : plus de dossier à côté de Waver.exe
rm(STAGE);
for (const old of [LEGACY, `${LEGACY}.old`, `${LEGACY}.tmp`]) {
  if (!removeIfUnused(old)) console.warn(`  ${path.relative(ROOT, old)} est encore utilisé (Waver ouvert depuis ce dossier) : ferme Waver puis supprime-le.`);
}

console.log('\n✓ Terminé :');
console.log('  release\\Waver-Setup.exe  l\'installateur à partager : double-clic, « Installer », c\'est prêt');
console.log('  release\\Waver.exe       la version portable, sans installation (un seul fichier)');
