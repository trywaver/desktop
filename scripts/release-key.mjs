// Clé de signature des mises à jour (Ed25519).
//
// La clé PRIVÉE reste sur le PC qui construit Waver, hors du projet : %USERPROFILE%\.rain-release\update-signing-key.pem
// (ou le chemin de la variable WAVER_SIGNING_KEY). Elle ne doit jamais être publiée ni envoyée sur GitHub.
// La clé PUBLIQUE est écrite dans src/main/update-key.js : chaque Waver installé l'utilise pour vérifier que
// version.json (et donc le SHA-256 de Waver-Setup.exe) vient bien de toi. Sans la clé privée, personne ne peut
// faire accepter un faux installateur aux Waver installés, même en remplaçant les fichiers de la release.
//
//   node scripts/release-key.mjs          crée la clé si elle n'existe pas, puis met à jour la clé publique
//
// Sauvegarde la clé privée (clé USB, gestionnaire de mots de passe) : perdue, les Waver installés n'accepteront
// plus de mise à jour automatique (il faudra réinstaller à la main une version avec une nouvelle clé).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KEY_FILE = process.env.WAVER_SIGNING_KEY || path.join(os.homedir(), '.rain-release', 'update-signing-key.pem');
const PUBLIC_FILE = path.join(ROOT, 'src', 'main', 'update-key.js');

export function loadPrivateKey() {
  if (!fs.existsSync(KEY_FILE)) return null;
  return crypto.createPrivateKey(fs.readFileSync(KEY_FILE, 'utf8'));
}

export function publicPem(priv) {
  return crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' }).toString().trim();
}

export function writePublicKey(priv) {
  const pem = publicPem(priv);
  fs.writeFileSync(PUBLIC_FILE, `// Clé publique de signature des mises à jour (Ed25519), écrite par scripts/release-key.mjs.
// Seule la clé privée correspondante, gardée hors du projet, peut signer un version.json accepté par Waver.
export const UPDATE_PUBLIC_KEY = \`${pem}\`;
`);
  return pem;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let priv = loadPrivateKey();
  if (!priv) {
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    fs.writeFileSync(KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    priv = privateKey;
    console.log(`✓ Nouvelle clé privée : ${KEY_FILE}`);
    console.log('  Sauvegarde-la en lieu sûr et ne la publie jamais.');
  } else {
    console.log(`✓ Clé privée trouvée : ${KEY_FILE}`);
  }
  writePublicKey(priv);
  console.log(`✓ Clé publique écrite dans ${path.relative(ROOT, PUBLIC_FILE)}`);
}
