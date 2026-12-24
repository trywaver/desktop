// Paroles — cache local (mémoire + fichier dans le dossier de données de Waver) et déduplication des requêtes.
// Trouvé : gardé 30 jours (paroles relues sans réseau). Introuvable : 6 h (les sources s'enrichissent).
// Erreur réseau / limitation : jamais mis en cache (on réessaiera au prochain passage).
import fsp from 'node:fs/promises';

export const CACHE_DEFAULTS = Object.freeze({ ttlMs: 30 * 86400_000, negativeTtlMs: 6 * 3600_000, maxEntries: 400, saveDelayMs: 2000 });

export function createLyricsCache({ file = null, now = () => Date.now(), ...opts } = {}) {
  const cfg = { ...CACHE_DEFAULTS, ...opts };
  const map = new Map(); // clé → { at, ttl, value }
  let loaded = !file, loading = null, saveTimer = null;

  async function load() {
    if (loaded) return;
    loading ??= (async () => {
      try {
        const raw = JSON.parse(await fsp.readFile(file, 'utf8'));
        // v1 : mot à mot de NetEase gardé avec des mots collés (parsers.js, respace) ; il est redemandé une fois
        const glued = (e) => (raw.v || 1) < 2 && e.value?.provider === 'netease' && e.value.syncLevel !== 'line_level';
        for (const [k, e] of Object.entries(raw?.entries || {})) if (e && now() - e.at < e.ttl && !glued(e)) map.set(k, e);
      } catch { /* pas encore de cache, ou fichier abîmé : on repart de zéro */ }
      loaded = true;
    })();
    await loading;
  }
  function scheduleSave() {
    if (!file) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        const tmp = file + '.tmp';
        await fsp.writeFile(tmp, JSON.stringify({ v: 2, entries: Object.fromEntries(map) }));
        await fsp.rename(tmp, file);
      } catch { /* disque plein ou dossier absent : le cache mémoire suffit */ }
    }, cfg.saveDelayMs);
    saveTimer.unref?.();
  }

  return {
    /** @returns {Promise<{ hit: boolean, value?: any }>} */
    async get(key) {
      await load();
      const e = map.get(key);
      if (!e) return { hit: false };
      if (now() - e.at >= e.ttl) { map.delete(key); return { hit: false }; }
      map.delete(key); map.set(key, e); // le plus récent passe en fin de file
      return { hit: true, value: e.value };
    },
    async set(key, value) {
      await load();
      map.delete(key);
      map.set(key, { at: now(), ttl: value ? cfg.ttlMs : cfg.negativeTtlMs, value });
      while (map.size > cfg.maxEntries) map.delete(map.keys().next().value);
      scheduleSave();
    },
    async delete(key) { await load(); if (map.delete(key)) scheduleSave(); },
    async clear() { await load(); map.clear(); scheduleSave(); },
    get size() { return map.size; },
  };
}

/** Une même recherche lancée deux fois en même temps ne part qu'une fois. */
export function createInflight() {
  const pending = new Map();
  return (key, fn) => {
    if (pending.has(key)) return pending.get(key);
    const p = Promise.resolve().then(fn).finally(() => pending.delete(key));
    pending.set(key, p);
    return p;
  };
}
