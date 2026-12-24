// Quelle version de Waver est la plus récente (src/main/updater.js). Sans Electron : testé par scripts/test-updates.mjs.

// 2.0.0-alpha.1 < 2.0.0-beta < 2.0.0 < 2.0.1
export function cmpVersion(a, b) {
  const parse = (v) => {
    const [core, pre = ''] = String(v || '0').replace(/^v/i, '').split('-', 2);
    return { n: core.split('.').map((x) => parseInt(x, 10) || 0), pre };
  };
  const A = parse(a), B = parse(b);
  for (let i = 0; i < 3; i++) if ((A.n[i] || 0) !== (B.n[i] || 0)) return (A.n[i] || 0) - (B.n[i] || 0);
  if (A.pre === B.pre) return 0;
  if (!A.pre) return 1;
  if (!B.pre) return -1;
  return A.pre.localeCompare(B.pre, 'en', { numeric: true });
}

// date écrite à la fin du build : « 1.0.2-20261218-150915 » → « 20261218-150915 »
const stamp = (build) => /(\d{8}-\d{6})$/.exec(String(build || ''))?.[1] || '';

// la version en ligne remplace-t-elle la nôtre ? À numéro égal, seulement si elle a été construite après : un Waver
// installé à la main avant sa publication ne doit pas être remplacé par l'ancienne version encore en ligne
export function isNewer(online, own) {
  const c = cmpVersion(online.version, own.version);
  if (c || !online.build) return c > 0;
  const a = stamp(online.build), b = stamp(own.build);
  return a && b ? a > b : online.build !== own.build;
}
