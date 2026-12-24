// Chargé dans <head>, avant le premier affichage : pose le thème enregistré pour que la fenêtre s'ouvre directement
// dans la bonne couleur (en Blanc, pas d'éclair noir au démarrage). boot.js prend ensuite le relais.
try {
  const saved = JSON.parse(localStorage.getItem('waver:settings') || '{}');
  if (saved.theme === 'papier' || saved.theme === 'waver') document.documentElement.dataset.theme = saved.theme;
} catch { /* réglages illisibles : thème par défaut */ }
