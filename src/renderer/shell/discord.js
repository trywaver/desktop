// Présence Discord, côté interface : envoie les réglages et l'état de lecture au processus principal. Toujours active.
// Envois regroupés (Discord accepte au plus 5 mises à jour par 20 s) ; un saut dans le morceau recale le temps.
import { ctx } from '../context.js';
import { getLang } from '../core/i18n.js';

// réglage de l'interface → option du processus principal
export const DISCORD_KEYS = {
  discordId: 'clientId', discordType: 'activity', discordStatus: 'statusDisplay',
  discordCover: 'showCover', discordTime: 'showTime', discordAlbum: 'showAlbum',
  discordPaused: 'showPaused', discordLocal: 'shareLocal',
  discordOneLine: 'titleArtistLine', discordArtistAlbum: 'artistAlbumLine', discordSwap: 'swap',
  discordBy: 'prefixBy', discordOnAlbum: 'prefixOn', discordAlbumNoArtist: 'albumIfNoArtist', discordHideInfo: 'hideInfo',
  discordPauseIcon: 'pauseIcon', discordFreeze: 'freezePaused', discordPausedFor: 'pausedSince',
  discordSmall: 'smallImage', discordFallback: 'fallbackImage', discordTarget: 'target',
  discordBtnSite: 'siteButton', discordBtnSiteText: 'siteLabel', discordBtnCommunity: 'communityButton', discordBtnCommunityText: 'communityLabel',
};

export function initDiscord() {
  const { api, player, settings } = ctx;
  const listeners = new Set();
  let state = { status: 'off', user: null };
  let timer = 0, mark = { t: 0, at: 0 };
  if (!api.discord) return { get state() { return state; }, onStatus: () => () => {} };

  // la carte Discord parle la langue de Waver (« par », « En pause »…)
  const options = () => ({ ...Object.fromEntries(Object.entries(DISCORD_KEYS).map(([k, o]) => [o, settings.get(k)])), lang: getLang() });
  const publish = (st) => { state = st || state; listeners.forEach((fn) => fn(state)); };

  function sync(now = false) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const t = player.current;
      mark = { t: player.time, at: performance.now() };
      api.discord.update(t ? {
        id: t.id, title: t.title, artist: t.artist, album: t.album,
        duration: player.duration, time: player.time, playing: player.playing,
      } : null);
    }, now ? 0 : 900);
  }

  settings.on('change', (k) => {
    if (k !== '*' && !(k in DISCORD_KEYS)) return;
    api.discord.configure(options());
    sync(true);
  });
  player.on('track', () => sync());
  player.on('state', () => sync());
  player.on('time', () => {
    if (!player.playing || !mark.at) return;
    const expect = mark.t + (performance.now() - mark.at) / 1000;
    if (Math.abs(player.time - expect) > 2.5) { mark = { t: player.time, at: performance.now() }; sync(); }
  });
  api.discord.onStatus((st) => { publish(st); if (st?.status === 'connected') sync(true); });
  api.discord.status().then(publish).catch(() => {});
  api.discord.configure(options());
  sync();

  return { get state() { return state; }, onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
}
