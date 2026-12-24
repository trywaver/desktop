// Liens « waver://open/… » : le bouton « Ouvrir dans Waver » de link.tryrain.fun.
//
//   Windows lance Waver avec le lien en argument. Une instance déjà ouverte le reçoit (second-instance). Il est gardé ici
//   jusqu'à ce que l'interface soit prête à le prendre (link:take), puis lu par renderer/core/share-link.js, qui vérifie
//   tout : rien n'est ouvert d'autre qu'un album, un artiste, un titre ou une playlist.
//   Une longue playlist dépasse ce que le navigateur accepte de transmettre : la page copie alors son lien et ouvre
//   « waver://open/paste » ; Waver lit le presse-papiers, et ne garde que ce qui est un lien de partage.
import { app, clipboard } from 'electron';
import { OLD_SCHEME } from './old-name.js';
import { LINK_SITE, MAX_LINK, shortId } from '../renderer/core/share-link.js';

// rain:// : la page des liens l'utilise encore, les Rain pas encore mis à jour ne connaissent que lui
const SCHEMES = ['waver', OLD_SCHEME];
const OPEN = /^(?:waver|rain):\/\/open\/[\x21-\x7e]+$/i; // un lien encodé : ni espace ni guillemet

export function createLinks({ send, target, fetch }) {
  let pending = null;
  const made = new Map(); // lien complet → lien court déjà obtenu
  return {
    // Liens courts (community/link/worker.mjs). Seul le contenu du lien est envoyé. '' : le service ne répond pas
    async short(full) {
      if (!full.startsWith(LINK_SITE) || full.length > MAX_LINK) return '';
      if (made.has(full)) return made.get(full);
      const r = await fetch(`${LINK_SITE}new`, { method: 'POST', headers: { 'X-Rain': '1', 'Content-Type': 'text/plain' }, body: full, credentials: 'omit', signal: AbortSignal.timeout(5000) });
      const url = r.ok ? (await r.text()).trim() : '';
      if (!shortId(url)) return '';
      made.set(full, url);
      return url;
    },
    // lien complet derrière un lien court ; '' s'il n'existe pas (vérifié ensuite par parseLink)
    async long(id) {
      const r = await fetch(`${LINK_SITE}${id}?raw`, { credentials: 'omit', signal: AbortSignal.timeout(8000) });
      if (r.status === 404) return '';
      if (!r.ok) throw new Error(`liens HTTP ${r.status}`);
      const full = (await r.text()).trim();
      return full.startsWith(LINK_SITE) && full.length <= MAX_LINK ? full : '';
    },
    async receive(argv) {
      const link = (argv || []).find((a) => OPEN.test(a) && a.length <= MAX_LINK);
      if (!link) return;
      if (/^\w+:\/\/open\/paste\/?$/i.test(link)) {
        const text = (await clipboard.readText().catch(() => '')).trim();
        if (!text.startsWith(LINK_SITE) || text.length > MAX_LINK) return;
        pending = text;
      } else pending = link;
      send('link:open');
    },
    take() { const l = pending; pending = null; return l; },
    async copy(url) {
      if (!url.startsWith(LINK_SITE) || url.length > MAX_LINK) return false;
      await clipboard.writeText(url);
      return true;
    },
    // Waver installé (ou portable) répond aux liens waver:// de ce compte Windows. « -- » : ce qui suit n'est jamais lu
    // comme une option du programme. Réécrit seulement s'il a changé (autre dossier).
    register() {
      if (!app.isPackaged) return;
      const { exe, args } = target(), rest = [...args, '--'];
      for (const s of SCHEMES) try { if (!app.isDefaultProtocolClient(s, exe, rest)) app.setAsDefaultProtocolClient(s, exe, rest); } catch (e) { console.error('[liens]', e); }
    },
  };
}
