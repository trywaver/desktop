// Protocole interne waver:// — sert l'interface, les pochettes et l'audio.
//   waver://app/<fichier de l'interface>
//   waver://app/track/<id>     → audio (fichier local ou flux relayé)
//   waver://app/clip/<id>/v|a  → image ou son d'un clip, par plages d'octets
//   waver://app/cover/<nom>    → pochette ou image d’artiste en cache (ou distante, téléchargée à la demande)
//   waver://app/cover/<nom>?s=160  → sa miniature (petites vignettes), faite à la première demande
//   waver://app/wordmark/<ArtistID>.webp          → logo d'artiste enregistré (wordmarks/)
//   waver://app/wordmark/pending/<ArtistID>.webp  → aperçu d'un logo détecté, pas encore enregistré
import { protocol } from 'electron';
import path from 'node:path';
import { RENDERER_DIR, ICON_FILE } from './core/paths.js';
import { sendFile, sendWhole } from './core/send-file.js';
import { REMOTE_COVER, ARTIST_IMAGE } from './library/covers.js';
import { isWithin } from './library/library-service.js';
import { OLD_SCHEME } from './old-name.js';

export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    // codeCache : Chromium garde le code déjà compilé de l'interface d'un lancement à l'autre (vérifié par l'empreinte
    // du fichier : une mise à jour n'utilise jamais l'ancien)
    { scheme: 'waver', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true } },
    { scheme: OLD_SCHEME, privileges: { standard: true, secure: true } }, // seulement pour relire d'anciens réglages (old-settings.js)
  ]);
}

export function registerProtocol({ streams, clips, covers, catalog, library, wordmarks }) {
  protocol.handle('waver', (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app') return new Response('interdit', { status: 403 });
    const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);

    if (parts[0] === 'track') return streams.respond(parts[1] || '', request);

    if (parts[0] === 'clip') return clips.respond(parts[1] || '', parts[2] || '', request);

    if (parts[0] === 'cover') {
      const name = path.basename(parts[1] || '');
      const size = Number(url.searchParams.get('s')) || 0;
      const serve = (f) => (f ? (size ? covers.thumb(f, size).then((g) => sendWhole(g)) : sendFile(f, request)) : new Response('introuvable', { status: 404 }));
      if (REMOTE_COVER.test(name)) {
        const id = name.slice(3, -4);
        const provider = catalog.providerForTrack(id);
        const hint = library.get(id)?.thumb || catalog.hintFor(id), page = library.get(id)?.url || catalog.known(id)?.url;
        const candidates = provider ? provider.coverCandidates(id, hint, page) : [];
        return covers.remote(name, candidates).then(serve);
      }
      if (ARTIST_IMAGE.test(name)) {
        return covers.remote(name, catalog.imageSources(name)).then(serve);
      }
      return size ? serve(covers.file(name)) : sendFile(covers.file(name), request);
    }

    if (parts[0] === 'wordmark') {
      const pending = parts[1] === 'pending' && parts.length === 3;
      const f = (pending || parts.length === 2) ? wordmarks.fileFor(parts[parts.length - 1], pending) : null;
      return f ? sendFile(f, request) : new Response('introuvable', { status: 404 });
    }

    if (parts[0] === 'icon.png') return sendFile(ICON_FILE, request);

    const file = path.join(RENDERER_DIR, ...(parts.length ? parts : ['index.html']));
    if (!isWithin(RENDERER_DIR, file)) return new Response('interdit', { status: 403 });
    return sendWhole(file, { cache: false });
  });
}
