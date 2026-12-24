// Client Discord Rich Presence minimal : parle à l'appli Discord du PC par son canal local
// (discord-ipc-0…9), sans bibliothèque. Repris de Waver 2.0.1.
//   configure({ enabled, clientId, target }) → connexion / déconnexion (nouvelle tentative toutes les 15 s) ;
//                                         target : ID du compte Discord choisi ('' : le premier Discord ouvert)
//   scan()                           → Discord ouverts sur le PC, avec leur compte et leur version
//   setActivity(activity | null)     → envoyée dès que la connexion est prête, jamais deux fois la même
import net from 'node:net';
import path from 'node:path';

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

export function pipePath(i) {
  if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${i}`;
  const base = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp';
  return path.join(base.replace(/\/$/, ''), `discord-ipc-${i}`);
}

export function encode(op, data) {
  const json = Buffer.from(JSON.stringify(data), 'utf8');
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(json.length, 4);
  return Buffer.concat([head, json]);
}

// Quel Discord : chaque appli Discord ouverte sur le PC (Discord, PTB, Canary, Vesktop…) a son propre canal.
// Sa réponse READY donne le compte connecté et la version (adresse de son API) : de quoi les lister et choisir.
export function clientKind(config) {
  const api = String(config?.api_endpoint || '');
  if (/canary\./i.test(api)) return 'canary';
  if (/ptb\./i.test(api)) return 'ptb';
  if (/(^|\/\/)discord\.com/i.test(api)) return 'stable';
  return 'other';
}
const AVATAR_HASH = /^(a_)?[a-f0-9]{32}$/;
const userOf = (u) => (u?.id ? { id: String(u.id), name: String(u.global_name || u.username || ''), username: String(u.username || ''), avatar: AVATAR_HASH.test(String(u.avatar || '')) ? String(u.avatar) : '' } : null);
const drop = (s) => { try { s.removeAllListeners(); s.on('error', () => {}); s.destroy(); } catch { /* déjà fermé */ } };

// Poignée de main sur un canal ouvert : { user, client, rest } à la réception de READY, { refused } si Discord
// refuse l'ID d'application, null sans réponse
function hello(s, clientId, ms = 3000) {
  return new Promise((resolve) => {
    let b = Buffer.alloc(0), done = false;
    const finish = (v) => {
      if (done) return;
      done = true; clearTimeout(timer);
      s.removeListener('data', onChunk); s.removeListener('close', onEnd);
      resolve(v);
    };
    const onEnd = () => finish(null);
    const onChunk = (chunk) => {
      b = Buffer.concat([b, chunk]);
      while (b.length >= 8) {
        const op = b.readInt32LE(0), len = b.readInt32LE(4);
        if (b.length < 8 + len) break;
        let msg = null;
        try { msg = JSON.parse(b.subarray(8, 8 + len).toString('utf8')); } catch { /* trame illisible */ }
        b = b.subarray(8 + len);
        if (op === OP.CLOSE) return finish({ refused: true });
        if (op === OP.PING) { try { s.write(encode(OP.PONG, msg)); } catch { /* rien */ } continue; }
        if (msg?.cmd === 'DISPATCH' && msg.evt === 'READY') return finish({ user: userOf(msg.data?.user), client: clientKind(msg.data?.config), rest: b });
      }
    };
    const timer = setTimeout(onEnd, ms);
    s.on('error', () => {}); // une erreur ferme le canal : « close » répond null
    s.on('data', onChunk); s.once('close', onEnd);
    try { s.write(encode(OP.HANDSHAKE, { v: 1, client_id: clientId })); } catch { finish(null); }
  });
}

export function createDiscordRpc({ onStatus = () => {}, connectPipe = (p) => net.createConnection(p), pipe = pipePath, retryMs = 15000, pipes = 10 } = {}) {
  let sock = null, ready = false, clientId = '', enabled = false, target = '', busy = false;
  let buf = Buffer.alloc(0), nonce = 0, retryTimer = 0, pending = null, lastSent = '', typeOk = true;
  let status = 'off', user = null, current = null; // current : { pipe, user, client } du Discord utilisé
  const setStatus = (s, u) => {
    if (u !== undefined) user = u;
    if (s !== status || u) { status = s; onStatus({ status, user }); }
  };

  function cleanup() {
    ready = false;
    if (sock) drop(sock);
    sock = null; current = null; buf = Buffer.alloc(0); lastSent = '';
  }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    if (enabled && clientId) retryTimer = setTimeout(connect, retryMs);
  }
  function tryPipe(i) {
    return new Promise((resolve) => {
      const s = connectPipe(pipe(i));
      const fail = () => { drop(s); resolve(null); };
      s.once('connect', () => { s.removeListener('error', fail); s.on('error', () => {}); resolve(s); });
      s.once('error', fail);
      setTimeout(() => { if (s.connecting) fail(); }, 1500);
    });
  }
  // Premier Discord qui répond (target vide), sinon celui du compte choisi : jamais un autre compte à sa place
  async function connect() {
    clearTimeout(retryTimer);
    if (!enabled || !clientId || sock || busy) return;
    busy = true;
    setStatus('connecting');
    const want = target, id = clientId;
    let found = null, refused = false;
    try {
      for (let i = 0; i < pipes && !found; i++) {
        const s = await tryPipe(i);
        if (!s) continue;
        const hi = await hello(s, id);
        if (hi?.refused) refused = true;
        if (!hi?.user || (want && hi.user.id !== want)) { drop(s); continue; }
        found = { s, i, ...hi };
      }
    } finally { busy = false; }
    // réglages changés pendant la recherche : on recommence avec les nouveaux
    if (found && (!enabled || sock || want !== target || id !== clientId)) { drop(found.s); found = null; if (enabled && !sock) { connect(); return; } }
    if (!found) { if (enabled) { setStatus(refused ? 'error' : want ? 'missing' : 'closed'); scheduleRetry(); } return; }
    sock = found.s;
    current = { pipe: found.i, user: found.user, client: found.client };
    sock.on('data', onData);
    sock.on('close', () => { cleanup(); setStatus(target ? 'missing' : 'closed'); scheduleRetry(); });
    ready = true;
    setStatus('connected', { ...found.user, client: found.client });
    if (found.rest?.length) onData(found.rest);
    flush();
  }

  function onData(chunk) {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 8) {
      const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
      if (buf.length < 8 + len) break;
      let msg = null;
      try { msg = JSON.parse(buf.subarray(8, 8 + len).toString('utf8')); } catch { /* trame illisible */ }
      buf = buf.subarray(8 + len);
      if (op === OP.PING) { sock?.write(encode(OP.PONG, msg)); continue; }
      if (op === OP.CLOSE) { cleanup(); setStatus('error'); scheduleRetry(); return; }
      if (!msg) continue;
      if (msg.cmd === 'SET_ACTIVITY' && msg.evt === 'ERROR' && typeOk) {
        // version de Discord qui refuse « Écoute » ou le choix du statut : on renvoie sans ces champs
        typeOk = false; lastSent = ''; flush();
      }
    }
  }

  function send(activity) {
    if (!ready || !sock) return;
    const key = JSON.stringify(activity);
    if (key === lastSent) return;
    lastSent = key;
    sock.write(encode(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(++nonce) }));
  }
  function flush() {
    if (!ready) return;
    if (!pending) { send(null); return; }
    const a = { ...pending };
    if (!typeOk) { delete a.type; delete a.status_display_type; }
    send(a);
  }

  return {
    // target : ID du compte Discord où afficher la présence ('' : le premier Discord ouvert)
    configure({ enabled: en, clientId: id, target: tg = '' }) {
      const idOk = /^\d{15,25}$/.test(String(id || ''));
      const t = /^\d{15,25}$/.test(String(tg || '')) ? String(tg) : '';
      const changed = String(id || '') !== clientId || t !== target;
      enabled = !!en && idOk;
      clientId = idOk ? String(id) : '';
      target = t;
      if (!enabled) {
        clearTimeout(retryTimer);
        if (sock) { try { send(null); } catch { /* rien */ } }
        cleanup(); setStatus(idOk || !en ? 'off' : 'badid', null);
        return;
      }
      // autre compte choisi : la présence quitte l'ancien Discord avant d'aller sur le nouveau
      if (changed && sock) { try { send(null); } catch { /* rien */ } cleanup(); }
      connect();
    },
    // Discord ouverts sur le PC : [{ pipe, user, client, current }]. Celui déjà utilisé n'est pas rouvert
    // (une 2e connexion pourrait faire clignoter la présence).
    async scan(id = clientId) {
      if (!/^\d{15,25}$/.test(String(id || ''))) return [];
      const out = [];
      for (let i = 0; i < pipes; i++) {
        if (current && sock && current.pipe === i) { out.push({ ...current, current: true }); continue; }
        const s = await tryPipe(i);
        if (!s) continue;
        const hi = await hello(s, String(id));
        drop(s);
        if (hi?.user) out.push({ pipe: i, user: hi.user, client: hi.client, current: false });
      }
      return out;
    },
    setActivity(a) { pending = a || null; flush(); },
    get status() { return { status, user }; },
    close() { enabled = false; clearTimeout(retryTimer); if (sock) { try { send(null); } catch { /* rien */ } } cleanup(); },
  };
}
