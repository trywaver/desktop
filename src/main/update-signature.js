// Signature des mises à jour : ce qui est signé dans version.json, et sa vérification.
// Partagé par scripts/build-setup.mjs (signature) et src/main/updater.js (vérification).
import crypto from 'node:crypto';

// Les champs qui décident de ce qui sera installé. Ordre et format fixes : une seule écriture possible.
// « rain-update-v1 » ne change pas : les Rain déjà installés vérifient la signature avec ce texte.
export function signedPayload(m) {
  return ['rain-update-v1', m.version, m.build || '', m.url, String(m.size), String(m.sha256 || '').toLowerCase()].join('\n');
}

export function signManifest(m, privateKey) {
  return crypto.sign(null, Buffer.from(signedPayload(m)), privateKey).toString('base64');
}

export function verifyManifest(m, publicKeyPem) {
  if (!publicKeyPem || typeof m?.sig !== 'string' || !/^[0-9a-f]{64}$/i.test(String(m.sha256 || '')) || !(m.size > 0)) return false;
  try {
    return crypto.verify(null, Buffer.from(signedPayload(m)), publicKeyPem, Buffer.from(m.sig, 'base64'));
  } catch { return false; }
}
