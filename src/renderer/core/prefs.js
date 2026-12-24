// Préférences locales de l'interface (localStorage). Les données de l'utilisateur
// (bibliothèque, playlists, coups de cœur, historique) vivent côté process principal.
export const prefs = {
  get(key, fallback) {
    try { const v = localStorage.getItem(`waver:${key}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, val) {
    try { localStorage.setItem(`waver:${key}`, JSON.stringify(val)); } catch { /* quota */ }
  },
  remove(key) { try { localStorage.removeItem(`waver:${key}`); } catch { /* rien */ } },
};
