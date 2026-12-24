// Lit le localStorage de rain://app : une page vide de ce protocole, jamais affichée (voir old-name.js).
import { protocol, WebContentsView } from 'electron';
import { OLD_SCHEME } from './old-name.js';

export async function readOldSettings() {
  protocol.handle(OLD_SCHEME, () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }));
  // une vue et non une fenêtre : la fermer ne déclenche pas « window-all-closed », qui quitterait Waver
  const { webContents } = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } });
  try {
    await webContents.loadURL(`${OLD_SCHEME}://app/`);
    return await webContents.executeJavaScript('({ ...localStorage })');
  } finally {
    webContents.close();
    protocol.unhandle(OLD_SCHEME);
  }
}
