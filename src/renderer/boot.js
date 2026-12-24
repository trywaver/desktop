// Point d'entrée de l'interface. Au premier lancement, l'écran de bienvenue (shell/onboarding.js) passe
// d'abord : langue, pseudo, ambiance. L'application (app.js) n'est chargée qu'ensuite, pour que tous ses
// textes soient dans la langue choisie ; l'écran de bienvenue s'efface une fois Waver prêt derrière lui.
// Restauration d'une sauvegarde (main/backup.js) : les réglages de l'interface sont remis avant d'être lus.
try {
  const local = await window.waver?.data?.pendingLocal?.();
  if (local && typeof local === 'object') {
    for (const k of Object.keys(localStorage)) if (k.startsWith('waver:')) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(local)) if (k.startsWith('waver:') && typeof v === 'string') localStorage.setItem(k, v);
  }
} catch (e) { console.error('Waver : réglages de la sauvegarde', e); }
const { settings } = await import('./state/settings.js');
const { getLang, loadLang, LANGS } = await import('./core/i18n.js');

// Thème : posé ici, avant l'écran de bienvenue et l'application, puis à chaque changement. La fenêtre le suit
// (fond et filet de la couleur du cadre, main/window-effects.js).
const applyTheme = () => {
  const theme = settings.get('theme');
  document.documentElement.dataset.theme = theme;
  window.waver?.window?.setTheme?.(theme);
};
applyTheme();
settings.on('change', (k) => { if (k === 'theme' || k === '*') applyTheme(); });

let leave = null;
if (!settings.get('onboarded')) {
  // premier lancement : pas d'écran « Quoi de neuf » (shell/whats-new.js), tout est nouveau
  try { sessionStorage.setItem('waver:first-run', '1'); } catch { /* pas de stockage */ }
  // l'écran de bienvenue laisse changer de langue à la volée : on charge les trois dictionnaires d'avance
  await Promise.all(LANGS.map((l) => loadLang(l.id)));
  try {
    const { runOnboarding } = await import('./shell/onboarding.js');
    leave = await runOnboarding();
  } catch (e) {
    console.error('Waver : écran de bienvenue indisponible', e);
    document.getElementById('onboard')?.remove();
  }
} else {
  // démarrage normal : on ne charge que la langue active (les autres restent sur le disque)
  await loadLang(getLang());
}
await import('./app.js');
leave?.();
