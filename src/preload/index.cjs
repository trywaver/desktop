// Pont sécurisé entre l'interface (sandbox) et le process principal.
// L'interface n'a accès qu'à cette API : window.waver.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const send = (ch) => (...a) => ipcRenderer.send(ch, ...a);
const listen = (ch) => (cb) => {
  const fn = (_e, data) => cb(data);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld('waver', {
  library: {
    get: invoke('library:get'),
    addFolders: invoke('library:addFolders'),
    removeFolder: invoke('library:removeFolder'),
    rescan: invoke('library:rescan'),
    showInFolder: invoke('library:showInFolder'),
    saveTracks: invoke('library:saveTracks'),
    removeTracks: invoke('library:removeTracks'),
    download: invoke('library:download'),
    setLocalMeta: invoke('library:setLocalMeta'),
    pickFolderTracks: invoke('library:pickFolderTracks'),
    addFiles: invoke('library:addFiles'),
    removeLocal: invoke('library:removeLocal'),
    onProgress: listen('library:progress'),
    onUpdated: listen('library:updated'),
    onDownloadProgress: listen('download:progress'),
  },
  collection: {
    get: invoke('collection:get'),
    savePlaylists: invoke('collection:savePlaylists'),
    setLikes: invoke('collection:setLikes'),
    addPlay: invoke('collection:addPlay'),
    clearHistory: invoke('collection:clearHistory'),
    listens: invoke('collection:listens'),
    forgotten: invoke('collection:forgotten'),
    importLegacy: invoke('collection:importLegacy'),
  },
  covers: {
    pick: invoke('covers:pick'),
    fromPath: invoke('covers:fromPath'),
  },
  wallpaper: {
    pick: invoke('wallpaper:pick'),
    fromPath: invoke('wallpaper:fromPath'),
  },
  // liens de partage : copier, et prendre celui que Windows vient d'ouvrir
  links: {
    copy: invoke('link:copy'),
    short: invoke('link:short'),
    long: invoke('link:long'),
    take: invoke('link:take'),
    onOpen: listen('link:open'),
  },
  catalog: {
    tracks: invoke('catalog:tracks'),
    imageUrl: invoke('catalog:imageUrl'),
    albumVideo: invoke('catalog:albumVideo'),
    search: invoke('catalog:search'),
    artists: invoke('catalog:artists'),
    discover: invoke('catalog:discover'),
    artist: invoke('catalog:artist'),
    artistSongs: invoke('catalog:artistSongs'),
    findArtist: invoke('catalog:findArtist'),
    discography: invoke('catalog:discography'),
    artistClips: invoke('catalog:artistClips'),
    album: invoke('catalog:album'),
    onFirstResults: listen('catalog:firstResults'),
  },
  // imports de playlists : lien ou fichier, en tâche de fond (main/catalog/import-jobs.js)
  imports: {
    link: invoke('import:link'),
    openFile: invoke('import:openFile'),
    readFile: invoke('import:readFile'),
    lists: invoke('import:lists'),
    state: invoke('import:state'),
    stop: invoke('import:stop'),
    retry: invoke('import:retry'),
    forget: invoke('import:forget'),
    claim: invoke('import:claim'),
    linkPlaylist: invoke('import:linkPlaylist'),
    onProgress: listen('import:progress'),
    onFinished: listen('import:finished'),
  },
  clip: { open: invoke('clip:open') },
  // artistes suivis, genres et artistes choisis : sur cet ordinateur (main/library/taste-service.js)
  taste: { get: invoke('taste:get'), follow: invoke('taste:follow'), set: invoke('taste:set') },
  stream: {
    prefetch: send('stream:prefetch'),
    why: invoke('stream:why'),
    setQuality: send('stream:quality'),
  },
  recommend: {
    get: invoke('recommend:get'),
    dislike: invoke('recommend:dislike'),
    next: invoke('recommend:next'),
    skip: invoke('recommend:skip'),
    suggest: invoke('recommend:suggest'),
    onUpdated: listen('recommend:updated'),
  },
  selections: { essentials: invoke('selections:essentials'), radio: invoke('selections:radio'), hits: invoke('selections:hits'), listsWith: invoke('selections:listsWith') },
  lyrics: { get: invoke('lyrics:get'), sources: invoke('lyrics:sources') },
  // logos d'artistes : index local, recherche iTunes, détection artistLogo, enregistrement, validation visuelle
  wordmarks: {
    list: invoke('wordmarks:list'),
    search: invoke('wordmarks:search'),
    detect: invoke('wordmarks:detect'),
    save: invoke('wordmarks:save'),
    validate: invoke('wordmarks:validate'),
    remove: invoke('wordmarks:remove'),
    clearHistory: invoke('wordmarks:clearHistory'),
    scan: invoke('wordmarks:scan'),
    cancelScan: invoke('wordmarks:cancelScan'),
    auto: invoke('wordmarks:auto'),
    onUpdated: listen('wordmarks:updated'),
    onProgress: listen('wordmarks:progress'),
  },
  genre: { get: invoke('genre:get'), artist: invoke('genre:artist') },
  discord: {
    configure: send('discord:configure'),
    update: send('discord:update'),
    preview: invoke('discord:preview'),
    openImages: invoke('discord:openImages'),
    openPortal: invoke('discord:openPortal'),
    status: invoke('discord:status'),
    scan: invoke('discord:scan'),
    onStatus: listen('discord:status'),
  },
  window: {
    minimize: send('window:minimize'),
    maximize: send('window:maximize'),
    close: send('window:close'),
    fullscreen: send('window:fullscreen'),
    setTheme: send('window:setTheme'), // 'beton' | 'waver' | 'papier' : couleur du cadre de la fenêtre
    onState: listen('window:state'),
  },
  // mini-lecteur : la fenêtre principale publie l'état et exécute les commandes, le mini-lecteur affiche et commande
  mini: {
    update: send('mini:state'),
    setIcons: send('mini:icons'),
    toggle: send('mini:toggle'),
    onCommand: listen('mini:command'),
    onOpen: listen('mini:open'),
    get: invoke('mini:get'),
    command: send('mini:command'),
    onState: listen('mini:state'),
    setLyrics: send('mini:lyrics'),
    getLyrics: invoke('mini:getLyrics'),
    onLyrics: listen('mini:lyrics'),
    setPrefs: send('mini:prefs'),
  },
  app: {
    info: invoke('app:info'),
    setLang: send('app:lang'),
    // démarrage avec l'ordinateur (réduit), croix qui réduit, vraie sortie
    configure: send('app:configure'),
    startup: invoke('app:startup'),
    setStartup: invoke('app:setStartup'),
    quit: send('app:quit'),
  },
  update: {
    state: invoke('update:state'),
    check: invoke('update:check'),
    install: invoke('update:install'),
    onStatus: listen('update:status'),
  },
  // sauvegarde / restauration de toutes les données (main/backup.js)
  data: {
    backup: invoke('data:backup'),
    restore: invoke('data:restore'),
    pendingLocal: invoke('data:pendingLocal'),
  },
  // images à partager (PNG)
  image: { copy: invoke('image:copy'), save: invoke('image:save') },
  pathForFile: (file) => webUtils.getPathForFile(file),
});
