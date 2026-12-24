// Acquisition : faire entrer des titres de catalogues externes dans la bibliothèque,
// soit en « streaming » (titre enregistré, sans fichier), soit en téléchargement (hors ligne).
// Les playlists entières passent par import-jobs.js, qui s'appuie sur ce module pour les télécharger.
export function createImportService({ library, youtube, downloadsDir }) {
  // items : [{ url, track }] (track : le titre demandé, s'il est connu)
  async function downloadUrls(items, onProgress) {
    const dir = downloadsDir();
    const got = [];
    let done = 0;
    for (const { url, track } of items) {
      try {
        const { meta } = await youtube.download(url, dir, (p) => onProgress?.({ state: 'downloading', done, total: items.length, percent: p }), track);
        got.push(meta.url);
        onProgress?.({ state: 'track', done: ++done, total: items.length, title: meta.title });
      } catch {
        onProgress?.({ state: 'track', done: ++done, total: items.length, title: null });
      }
    }
    library.ensureFolder(dir);
    await library.scan();
    return got.map((u) => library.findByUrl(u)?.id).filter(Boolean);
  }

  return {
    // Télécharge les titres d'une playlist, un par un ; ceux qui ont déjà leur fichier sont passés (reprise après une
    // coupure). Renvoie identifiant du titre en ligne → identifiant du fichier
    async downloadEntries(tracks, onProgress, stopped = () => false) {
      const dir = downloadsDir(), urls = new Map();
      let done = 0;
      for (const t of tracks) {
        if (stopped()) break;
        if (library.findByUrl(t.url)) urls.set(t.id, t.url);
        else {
          try {
            const { meta } = await youtube.download(t.provider === 'youtube' ? t.url : youtube.searchQueryFor(t), dir, (p) => onProgress?.({ state: 'downloading', done, total: tracks.length, percent: p, title: t.title }), t);
            urls.set(t.id, meta.url);
          } catch { /* signalé dans le compte rendu de l'import */ }
        }
        onProgress?.({ state: 'downloading', done: ++done, total: tracks.length, percent: 0, title: t.title });
      }
      library.ensureFolder(dir);
      await library.scan();
      const out = new Map();
      for (const [id, url] of urls) { const t = library.findByUrl(url); if (t) out.set(id, t.id); }
      return out;
    },
    saveTracks: (tracks) => library.addStreams(tracks),
    downloadTracks: (tracks, onProgress) => downloadUrls(tracks.filter((t) => t.url).map((t) => ({ url: t.url, track: t })), onProgress),
  };
}
