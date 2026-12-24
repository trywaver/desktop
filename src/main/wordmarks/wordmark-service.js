// Logos « wordmark » d'artistes (Apple Music Custom Artist Wordmarks) : détection, vérification, stockage local.
//
// Détection d'un artiste :
//   nom → iTunes Search (providers/apple-music.js) → Apple Artist ID (homonymes signalés, jamais choisis au hasard)
//   → page publique de l'artiste → artistLogo (données SSR) → adresse CDN construite depuis le modèle de la page
//   → deux déclinaisons : 1200×400 WebP (celle qu'on garde, identique aux 39 logos fournis) et 600×200 PNG (analysée
//   pixel par pixel, jamais gardée) → vérification (wordmarks/image-check.js) → fichier mis de côté (pending/)
//   → « Enregistrer » le range dans la bibliothèque locale, sans le retélécharger.
//
// Statuts : found (CUSTOM FOUND, vérifié) · not_found (page lue et comprise, pas d'artistLogo) · unverified (page non
// comprise, homonymes, ou image douteuse : validation visuelle) · error (réseau, HTTP, délai) · downloaded (rangé).
//
// Stockage : <données>/wordmarks/index.json + <ArtistID>.webp ; pending/<ArtistID>.webp pour les aperçus.
// L'Apple Artist ID est la clé : un artiste n'a qu'une entrée, quel que soit le nom sous lequel on l'a cherché.
// Les 39 logos fournis (assets/wordmarks + manifest.json) comptent : même ressource Apple, même contenu (SHA-256)
// ou même artiste → rien n'est retéléchargé.
//
// Aucune requête au changement de morceau : l'interface lit l'index local (wordmarks:list) une fois, puis les mises à jour.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJSON, debouncedWriter } from '../core/json-store.js';
import { BoundedMap } from '../core/http.js';
import { normName, logoUrl } from '../providers/apple-music.js';
import { sniff, webpInfo, pngInfo, analyzePixels, verdict } from './image-check.js';

const STORE_BOX = [1200, 400]; // déclinaison gardée : la même que les logos fournis
const CHECK_BOX = [600, 200];  // déclinaison PNG analysée (nativeImage ne lit pas le WebP)
const DAY = 24 * 3600 * 1000;
const FRESH = { found: 30 * DAY, not_found: 30 * DAY, downloaded: 365 * DAY, unverified: DAY, error: 10 * 60 * 1000 };
const HISTORY = 60, MAX_CHECKS = 3000;
const ID = /^\d{1,12}$/;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const str = (v, max = 200) => String(v ?? '').slice(0, max);


export function createWordmarkService({ apple, dir, bundledDir, decodePng, onUpdate = () => {}, onProgress = () => {} }) {
  const root = dir(), pendingDir = path.join(root, 'pending'), indexFile = path.join(root, 'index.json');
  let store = null, loading = null;
  const bundled = { list: [], byId: new Map(), byResource: new Map(), bySha: new Map() };
  const writer = debouncedWriter(indexFile, () => store, 300);
  const searchCache = new BoundedMap(200); // nom → résultat iTunes (6 h)
  const running = new Map();               // ArtistID → détection en cours (partagée)
  let scan = { running: false, done: 0, total: 0, current: '', found: 0, cancel: false };

  // ---------- chargement ----------
  async function loadBundled() {
    const man = await readJSON(path.join(bundledDir, 'manifest.json'), null);
    const entries = Array.isArray(man?.items) ? man.items : [];
    for (const e of entries) {
      const file = path.join(bundledDir, path.basename(String(e.file || '')));
      let sha = '';
      try { sha = sha256(await fsp.readFile(file)); } catch { continue; } // fichier absent : entrée ignorée
      const item = {
        key: str(e.key, 120), file: path.basename(file), artistId: ID.test(String(e.artistId || '')) ? String(e.artistId) : '',
        name: str(e.name), label: str(e.label), aliases: Array.isArray(e.aliases) ? e.aliases.map((a) => str(a)).slice(0, 8) : [],
        resource: str(e.resource, 400), sha256: sha, width: Number(e.width) || 0, height: Number(e.height) || 0,
        verified: sha === e.sha256, verifiedAt: str(e.verifiedAt, 40),
      };
      bundled.list.push(item);
      if (item.artistId && item.verified) bundled.byId.set(item.artistId, item);
      if (item.resource) bundled.byResource.set(item.resource, item);
      bundled.bySha.set(sha, item);
    }
  }
  const load = () => (loading ||= (async () => {
    await fsp.mkdir(pendingDir, { recursive: true });
    const d = await readJSON(indexFile, null);
    store = d && d.v === 1 ? d : { v: 1, items: {}, checks: {}, names: {}, history: [] };
    for (const k of ['items', 'checks', 'names']) if (!store[k] || typeof store[k] !== 'object') store[k] = {};
    if (!Array.isArray(store.history)) store.history = [];
    // fichier rangé disparu du disque : l'entrée n'a plus de sens
    for (const [id, it] of Object.entries(store.items)) {
      if (!fs.existsSync(path.join(root, it.file || ''))) { delete store.items[id]; if (store.checks[id]?.status === 'downloaded') delete store.checks[id]; }
    }
    await loadBundled().catch((e) => console.error('[wordmarks] manifeste', e));
    // aperçus orphelins (plus aucune détection n'y renvoie)
    for (const f of await fsp.readdir(pendingDir).catch(() => [])) {
      const id = f.replace(/\.webp$/, '');
      if (!['found', 'unverified'].includes(store.checks[id]?.status)) await fsp.unlink(path.join(pendingDir, f)).catch(() => {});
    }
  })());
  const save = () => {
    const ids = Object.keys(store.checks);
    for (const id of ids.slice(0, Math.max(0, ids.length - MAX_CHECKS))) if (!store.items[id]) delete store.checks[id];
    writer.schedule().catch((e) => console.error('[wordmarks] index', e));
  };
  const changed = () => { save(); onUpdate(snapshotSync()); };
  // action explicite (enregistrer, retirer, valider) : l'index est écrit tout de suite, pas 300 ms plus tard
  const changedNow = () => { changed(); writer.now(); };

  // ---------- vue d'ensemble pour l'interface ----------
  const userUrl = (it) => `waver://app/wordmark/${it.artistId}.webp?v=${it.sha256.slice(0, 10)}`;
  function snapshotSync() {
    if (!store) return null;
    const items = [
      ...Object.values(store.items).map((it) => ({ ...it, source: 'user', url: userUrl(it) })),
      ...bundled.list.map((b) => ({
        artistId: b.artistId, name: b.name, label: b.label, aliases: b.aliases, key: b.key, source: 'bundled', url: `waver://app/assets/wordmarks/${b.file}`,
        width: b.width, height: b.height, format: 'webp', resource: b.resource, sha256: b.sha256, verified: b.verified, savedAt: b.verifiedAt,
      })),
    ];
    const checks = Object.values(store.checks).sort((a, b) => (b.checkedAt || 0) - (a.checkedAt || 0)).slice(0, 300)
      .map((c) => ({ ...c, preview: ['found', 'unverified'].includes(c.status) && c.staged ? `waver://app/wordmark/pending/${c.artistId}.webp?v=${String(c.logo?.sha256 || '').slice(0, 10)}` : '' }));
    return { items, checks, names: store.names, history: store.history, scan: { ...scan, cancel: undefined } };
  }
  async function list() { await load(); return snapshotSync(); }

  const remember = (name, id) => { const k = normName(name); if (k && ID.test(id)) store.names[k] = id; };
  // une seule ligne par nom et par issue : la plus récente (une analyse relancée ne remplit pas l'historique)
  const pushHistory = (e) => {
    const k = normName(e.q || e.name);
    store.history = store.history.filter((h) => !(normName(h.q || h.name) === k && h.status === e.status && (h.artistId || '') === (e.artistId || '')));
    store.history.unshift({ ...e, at: Date.now() });
    store.history.length = Math.min(store.history.length, HISTORY);
  };
  // état local d'un artiste : déjà rangé (par toi ou fourni avec Waver) ?
  const localOf = (id) => (store.items[id] ? 'user' : bundled.byId.has(id) ? 'bundled' : null);

  // ---------- recherche (identification) ----------
  async function search(name, { record = true } = {}) {
    await load();
    const q = str(name).trim();
    if (!q) return { query: q, candidates: [], best: null };
    const ck = normName(q);
    let res = searchCache.get(ck);
    if (!res || Date.now() - res.at > 6 * 3600 * 1000) {
      onProgress({ q, step: 'search' });
      try {
        res = { ...(await apple.searchArtists(q)), at: Date.now() };
        searchCache.set(ck, res);
      } catch (e) {
        if (record) { pushHistory({ q, status: 'error', reason: e.message }); changed(); }
        return { query: q, candidates: [], best: null, error: { kind: e.kind || 'error', message: e.message } };
      }
    }
    const candidates = res.candidates.map((c) => ({ ...c, local: localOf(c.artistId), check: store.checks[c.artistId]?.status || null }));
    const best = res.best ? candidates.find((c) => c.artistId === res.best.artistId) : null;
    // l'historique garde l'issue : une détection suit une identification réussie et s'y inscrit elle-même
    if (record && (!best || res.ambiguous)) {
      pushHistory({ q, artistId: '', name: '', status: best ? 'ambiguous' : 'no_match', count: candidates.length });
      changed();
    }
    return { query: q, storefront: res.storefront, candidates, best, ambiguous: !!res.ambiguous, exactCount: res.exactCount || 0 };
  }

  // ---------- détection d'un artiste identifié ----------
  function detect({ artistId, name = '', storefront = 'us', force = false, autoSave = false, q = '' }) {
    const id = String(artistId || '');
    if (!ID.test(id)) return Promise.resolve({ artistId: id, status: 'error', reason: 'Apple Artist ID invalide' });
    if (running.has(id)) return running.get(id);
    const job = run({ id, name: str(name), storefront: /^[a-z]{2}$/.test(storefront) ? storefront : 'us', force, autoSave, q: str(q) })
      .finally(() => running.delete(id));
    running.set(id, job);
    return job;
  }

  async function run({ id, name, storefront, force, autoSave, q }) {
    await load();
    const prev = store.checks[id];
    if (!force && prev && Date.now() - (prev.checkedAt || 0) < (FRESH[prev.status] || 0)) return { ...prev, cached: true };
    const step = (s, extra = {}) => onProgress({ artistId: id, name, step: s, ...extra });
    const finish = (rec) => {
      store.checks[id] = rec;
      if (rec.name) remember(rec.name, id);
      if (name && rec.status !== 'error') remember(name, id);
      pushHistory({ q: q || name || rec.name, artistId: id, name: rec.name || name, status: rec.status });
      changed();
      step('done', { status: rec.status });
      return rec;
    };
    const base = { artistId: id, name: name || prev?.name || '', storefront, checkedAt: Date.now() };

    // 1. page publique → artistLogo
    step('page');
    let page;
    try { page = await apple.artistLogo(id, { storefront }); } catch (e) {
      return finish({ ...base, status: 'error', reason: e.message, errorKind: e.kind || 'error' });
    }
    if (page.name) base.name = page.name;
    base.pageUrl = page.pageUrl;
    if (page.state === 'unrecognized') return finish({ ...base, status: 'unverified', reason: page.reason });
    if (page.state === 'absent') return finish({ ...base, status: 'not_found', reason: page.reason });

    // 2. ressource déjà présente : rangée par toi, ou fournie avec Waver
    const logo = page.logo;
    const storeUrl = logoUrl(logo, ...STORE_BOX, 'webp');
    const info = { resource: logo.resource, cdnUrl: storeUrl, template: logo.template, sourceWidth: logo.width, sourceHeight: logo.height };
    const mine = store.items[id];
    if (mine && mine.resource === logo.resource) return finish({ ...base, status: 'downloaded', reason: 'Déjà enregistré dans ta bibliothèque de logos', logo: { ...info, sha256: mine.sha256, width: mine.width, height: mine.height, format: 'webp', bytes: mine.bytes }, verification: mine.verification });
    const pack = bundled.byResource.get(logo.resource);
    if (pack) return finish({ ...base, status: 'downloaded', bundled: pack.key, reason: 'Déjà fourni avec Waver (même ressource Apple)', logo: { ...info, sha256: pack.sha256, width: pack.width, height: pack.height, format: 'webp' }, verification: { level: 'valid', reasons: [] } });

    // 3. téléchargement des deux déclinaisons
    step('image');
    let stored, check;
    try {
      stored = await apple.fetchImage(storeUrl);
      check = await apple.fetchImage(logoUrl(logo, ...CHECK_BOX, 'png'));
    } catch (e) {
      return finish({ ...base, status: 'error', reason: `Image : ${e.message}`, errorKind: e.kind || 'error', logo: info });
    }

    // 4. vérification
    step('verify');
    const fmt = sniff(stored.buf);
    const storedInfo = fmt === 'webp' ? webpInfo(stored.buf) : fmt === 'png' ? pngInfo(stored.buf) : (fmt ? { format: fmt } : null);
    const analysis = pngInfo(check.buf);
    let metrics = null;
    if (analysis) {
      try { const d = decodePng(check.buf); if (d) metrics = analyzePixels(d.bitmap, d.width, d.height); } catch { /* image illisible : verdict « suspect » */ }
    }
    const v = verdict({ stored: storedInfo, analysis, metrics, expected: { width: logo.width, height: logo.height } });
    const sha = sha256(stored.buf);
    const logoRec = { ...info, sha256: sha, width: storedInfo?.width || 0, height: storedInfo?.height || 0, format: storedInfo?.format || fmt || '?', bytes: stored.buf.length, alpha: !!storedInfo?.alpha };
    const verification = { level: v.level, reasons: v.reasons, metrics, checkedWith: `${CHECK_BOX[0]}x${CHECK_BOX[1]} PNG` };

    // même contenu qu'un logo fourni (autre adresse, même image) : pas de doublon
    const same = bundled.bySha.get(sha);
    if (same) return finish({ ...base, status: 'downloaded', bundled: same.key, reason: 'Déjà fourni avec Waver (contenu identique)', logo: logoRec, verification });
    // format ou fichier inutilisable : erreur technique ; contenu qui n'est pas un logo : écarté (non vérifiable)
    const technical = !storedInfo || !['webp', 'png'].includes(storedInfo.format) || storedInfo.truncated || !storedInfo.width;
    if (v.level === 'invalid' && technical) return finish({ ...base, status: 'error', reason: `Image inutilisable : ${v.reasons.join(', ')}`, logo: logoRec, verification });

    await fsp.writeFile(path.join(pendingDir, `${id}.webp`), stored.buf);
    const rec = {
      ...base, logo: logoRec, verification, staged: true,
      status: v.level === 'valid' ? 'found' : 'unverified',
      reason: v.level === 'valid' ? 'artistLogo trouvé et vérifié' : v.level === 'suspect' ? `À vérifier visuellement : ${v.reasons.join(', ')}` : `Ressource écartée : ${v.reasons.join(', ')}`,
    };
    finish(rec);
    if (autoSave && rec.status === 'found') return saveWordmark(id);
    return rec;
  }

  // ---------- enregistrement local ----------
  async function saveWordmark(artistId) {
    await load();
    const id = String(artistId || ''), c = store.checks[id];
    if (!c) throw new Error('Aucune détection pour cet artiste');
    if (c.status === 'downloaded') return c;
    const approved = c.status === 'found' || (c.status === 'unverified' && c.verification?.manual === 'approved');
    if (!approved) throw new Error('Ce logo n\'est pas vérifié : rien n\'est enregistré');
    onProgress({ artistId: id, name: c.name, step: 'save' });
    const staged = path.join(pendingDir, `${id}.webp`);
    let buf = await fsp.readFile(staged).catch(() => null);
    if (!buf) {
      // aperçu effacé (redémarrage) : on retélécharge la même ressource et on vérifie que c'est bien la même image
      buf = (await apple.fetchImage(c.logo.cdnUrl)).buf;
      if (sha256(buf) !== c.logo.sha256) throw new Error('L\'image a changé depuis la détection : relance la détection');
    }
    if (sniff(buf) !== 'webp' && sniff(buf) !== 'png') throw new Error('Fichier inattendu');
    const file = `${id}.webp`;
    await fsp.writeFile(path.join(root, `${file}.tmp`), buf);
    await fsp.rename(path.join(root, `${file}.tmp`), path.join(root, file));
    await fsp.unlink(staged).catch(() => {});
    const prevItem = store.items[id];
    const aliases = [...new Set([...(prevItem?.aliases || []), ...Object.entries(store.names).filter(([, v]) => v === id).map(([k]) => k)])].slice(0, 12);
    store.items[id] = {
      artistId: id, name: c.name, aliases, storefront: c.storefront, pageUrl: c.pageUrl || '',
      resource: c.logo.resource, cdnUrl: c.logo.cdnUrl, file, sha256: c.logo.sha256,
      width: c.logo.width, height: c.logo.height, format: c.logo.format, bytes: buf.length,
      fetchedAt: c.checkedAt, savedAt: Date.now(), verification: c.verification, source: 'apple-music',
      // encre sombre et peu colorée (logo prévu pour un fond clair) : l'interface l'éclaircit sur ses fonds sombres
      tone: c.verification?.metrics && c.verification.metrics.lumMean < 70 && c.verification.metrics.saturation < 0.3 ? 'dark' : 'light',
    };
    store.checks[id] = { ...c, status: 'downloaded', staged: false, reason: 'Enregistré dans ta bibliothèque de logos', savedAt: Date.now() };
    pushHistory({ q: c.name, artistId: id, name: c.name, status: 'downloaded' });
    changedNow();
    onProgress({ artistId: id, name: c.name, step: 'done', status: 'downloaded' });
    return store.checks[id];
  }

  // validation visuelle d'un résultat douteux (« suspect ») : approuvé → enregistrable ; refusé → écarté
  async function validate(artistId, approved) {
    await load();
    const id = String(artistId || ''), c = store.checks[id];
    if (!c || c.status !== 'unverified' || c.verification?.level !== 'suspect' || !c.staged) throw new Error('Rien à valider pour cet artiste');
    if (approved) {
      store.checks[id] = { ...c, status: 'found', reason: 'Validé visuellement', verification: { ...c.verification, manual: 'approved', manualAt: Date.now() } };
    } else {
      await fsp.unlink(path.join(pendingDir, `${id}.webp`)).catch(() => {});
      store.checks[id] = { ...c, status: 'not_found', staged: false, reason: 'Écarté après vérification visuelle', verification: { ...c.verification, manual: 'rejected', manualAt: Date.now() } };
    }
    changedNow();
    return store.checks[id];
  }

  async function remove(artistId) {
    await load();
    const id = String(artistId || ''), it = store.items[id];
    if (!it) return snapshotSync();
    await fsp.unlink(path.join(root, it.file)).catch(() => {});
    delete store.items[id];
    delete store.checks[id];
    changedNow();
    return snapshotSync();
  }
  async function clearHistory() { await load(); store.history = []; changed(); return snapshotSync(); }

  // ---------- homonymes : départagés par les titres de l'artiste ----------
  // Titre comparable : sans « (feat. …) », « [2017 Remaster] », « - Live »…
  const songKey = (s) => normName(String(s || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, ''));
  const sameSong = (a, b) => {
    const x = songKey(a), y = songKey(b);
    if (x.length < 2 || y.length < 2) return false;
    return x === y || (Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x)));
  };
  // Parmi les artistes du même nom, celui à qui appartient un des titres connus (page d'artiste, morceau en cours) :
  // « Prince » + « Purple Rain » → le Prince de Purple Rain. Un titre que deux homonymes partagent ne tranche pas.
  // Faute de titre trouvé (catalogue iTunes incomplet : « Ninho »), un seul des homonymes présent dans toutes les
  // réponses suffit ; plusieurs, ou aucun : personne n'est choisi (jamais au hasard). 6 recherches iTunes au plus.
  async function pickByTitles(name, exact, titles) {
    if (!apple.searchSongs || !exact.length || !titles.length) return null;
    const byId = new Map(exact.map((c) => [c.artistId, c]));
    const sfs = [...new Set([exact[0].storefront, ...(apple.storefronts || [])].filter(Boolean))];
    const present = new Set(); // homonymes apparus dans les réponses, quel que soit le titre
    let tries = 0;
    search: for (const title of titles) {
      for (const sf of sfs) {
        if (tries++ >= 6) break search;
        let songs;
        try { songs = await apple.searchSongs(`${name} ${title}`, { storefront: sf }); } catch (e) { if (e.kind === 'paused') throw e; continue; }
        const mine = songs.filter((s) => byId.has(s.artistId));
        mine.forEach((s) => present.add(s.artistId));
        const owners = new Set(mine.filter((s) => sameSong(s.title, title)).map((s) => s.artistId));
        if (owners.size === 1) return byId.get([...owners][0]);
        if (owners.size > 1) break; // titre partagé : le suivant
      }
    }
    return present.size === 1 ? byId.get([...present][0]) : null;
  }

  // ---------- nom → artiste → logo, sans intervention (analyse de la bibliothèque, détection automatique) ----------
  // Un seul artiste du même nom : c'est lui. Plusieurs : celui que ses titres désignent (`titles`), sinon aucun
  // (« unverified », sans deviner). Homonymes, nom inconnu ou erreur : inscrits dans l'historique, d'où un clic permet
  // de choisir.
  async function lookup(name, { autoSave = true, titles = [] } = {}) {
    const hints = [...new Set((Array.isArray(titles) ? titles : []).map((t) => str(t).trim()).filter(Boolean))].slice(0, 4);
    const r = await search(name, { record: false });
    const note = (e) => { pushHistory({ q: str(name).trim(), artistId: '', name: '', ...e }); changed(); };
    if (r.error) { note({ status: 'error', reason: r.error.message }); return { name, status: 'error', reason: r.error.message, errorKind: r.error.kind }; }
    if (!r.best) { note({ status: 'no_match', count: r.candidates.length }); return { name, status: 'unverified', reason: 'Aucun artiste de ce nom sur Apple Music' }; }
    let best = r.best;
    if (r.ambiguous) {
      const exact = r.candidates.filter((c) => c.match === 'exact');
      try { best = await pickByTitles(r.query || name, exact, hints); } catch (e) { return { name, status: 'error', reason: e.message, errorKind: e.kind || 'error' }; }
      if (!best) {
        note({ status: 'ambiguous', count: r.candidates.length });
        return { name, status: 'unverified', reason: `${r.exactCount} artistes portent ce nom : choix manuel nécessaire`, candidates: exact };
      }
    }
    if (best.local === 'bundled') { remember(name, best.artistId); changed(); return { name, artistId: best.artistId, status: 'downloaded', bundled: true }; }
    return detect({ artistId: best.artistId, name: best.name, storefront: best.storefront, autoSave, q: name });
  }

  // Analyse de plusieurs artistes (ceux de ta bibliothèque) : une détection après l'autre, au rythme des files réseau.
  async function scanNames(names) {
    await load();
    if (scan.running) return snapshotSync().scan;
    const known = (n) => {
      const id = store.names[normName(n)];
      return (id && (store.items[id] || bundled.byId.has(id) || (store.checks[id] && Date.now() - store.checks[id].checkedAt < FRESH[store.checks[id].status])))
        || bundled.list.some((b) => normName(b.name) === normName(n));
    };
    const todo = [...new Set((Array.isArray(names) ? names : []).map((n) => str(n).trim()).filter(Boolean))].filter((n) => !known(n)).slice(0, 200);
    scan = { running: true, done: 0, total: todo.length, current: '', found: 0, cancel: false };
    onUpdate(snapshotSync());
    (async () => {
      for (const n of todo) {
        if (scan.cancel) break;
        scan.current = n;
        onUpdate(snapshotSync());
        try {
          const r = await lookup(n, { autoSave: true });
          if (r?.status === 'downloaded' && !r.bundled) scan.found++;
          if (r?.errorKind === 'paused') break; // Apple a demandé une pause : on s'arrête là
        } catch (e) { console.error('[wordmarks] analyse', n, e); }
        scan.done++;
      }
      scan = { ...scan, running: false, current: '' };
      changed();
    })();
    return snapshotSync().scan;
  }
  function cancelScan() { scan.cancel = true; return true; }

  // Détection automatique, toujours active : l'artiste en cours d'écoute et celui dont on ouvre la page, s'il n'a pas
  // de logo. Une à la fois : les demandes attendent leur tour (6 au plus ; le même artiste n'est cherché qu'une fois),
  // jamais pendant une analyse de bibliothèque ; mêmes règles qu'elle (homonymes départagés par leurs titres, jamais
  // devinés ; seuls les logos vérifiés sont enregistrés, et l'interface les affiche aussitôt ; pause d'Apple respectée).
  // L'interface ne demande un artiste qu'une fois de temps en temps (shell/wordmark-auto.js).
  const knownName = (name) => {
    const k = normName(name), id = store.names[k];
    const fresh = id && (store.items[id] || bundled.byId.has(id) || (store.checks[id] && Date.now() - store.checks[id].checkedAt < FRESH[store.checks[id].status]));
    return !!fresh || bundled.list.some((b) => normName(b.name) === k || normName(b.label) === k);
  };
  let autoChain = Promise.resolve();
  const autoQueue = new Map(); // nom normalisé → détection en attente ou en cours
  async function autoLookup(name, { titles = [] } = {}) {
    await load();
    name = str(name).trim();
    const k = normName(name);
    if (!k) return { name, status: 'skipped' };
    if (autoQueue.has(k)) return autoQueue.get(k);
    if (knownName(name)) return { name, status: 'known' };
    if (scan.running || autoQueue.size >= 6) return { name, status: 'skipped' };
    const job = autoChain.then(async () => {
      if (scan.running) return { name, status: 'skipped' };
      if (knownName(name)) return { name, status: 'known' }; // trouvé entre-temps (sous un autre nom, par l'analyse…)
      try { const r = await lookup(name, { autoSave: true, titles }); return { name, status: r?.status || 'error', bundled: !!r?.bundled }; }
      catch (e) { return { name, status: 'error', reason: String(e.message || e) }; }
    }).finally(() => autoQueue.delete(k));
    autoChain = job;
    autoQueue.set(k, job);
    return job;
  }

  // fichier servi par waver://app/wordmark/<id>.webp (rangé) ou waver://app/wordmark/pending/<id>.webp (aperçu)
  function fileFor(name, pending = false) {
    const m = /^(\d{1,12})\.webp$/.exec(String(name || ''));
    if (!m) return null;
    return pending ? path.join(pendingDir, `${m[1]}.webp`) : path.join(root, `${m[1]}.webp`);
  }

  return { list, search, detect, save: saveWordmark, validate, remove, clearHistory, lookup, scan: scanNames, cancelScan, auto: autoLookup, fileFor };
}
