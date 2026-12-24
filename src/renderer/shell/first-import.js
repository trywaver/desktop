// Playlists importées depuis l'écran de bienvenue. L'application n'est pas encore chargée à ce moment-là (boot.js) : le
// processus principal garde chaque import terminé jusqu'à ce que l'interface le réclame, et state/imports.js crée les
// playlists à son démarrage. Un import encore en cours quand on entre dans Waver continue, et arrive de la même façon.

/** importe une playlist depuis son lien ; renvoie { ok: true, name, ids, total, missing… } ou { ok: false, error } */
export async function importPlaylist(url) {
  let r;
  try { r = await window.waver.imports.link(url, 'stream'); } catch (e) { r = { ok: false, error: String(e?.message || e) }; }
  return r?.ok && r.ids?.length ? r : { ok: false, error: r?.error || '' };
}
