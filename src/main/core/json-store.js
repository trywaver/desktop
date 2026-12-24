// Persistance JSON : lecture tolérante, écriture atomique et sérialisée par fichier.
// Waver 1.x écrivait le même fichier depuis plusieurs tâches en parallèle (scan + ajout de flux)
// avec le même « .tmp » : les écritures pouvaient se croiser. Ici chaque fichier a sa file d'attente.
import fsp from 'node:fs/promises';
import path from 'node:path';

export async function readJSON(file, fallback) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return fallback; }
}

const chains = new Map();
export function writeJSON(file, data) {
  const json = JSON.stringify(data); // instantané pris tout de suite
  const prev = chains.get(file) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    const tmp = `${file}.tmp`;
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(tmp, json);
    await fsp.rename(tmp, file);
  });
  chains.set(file, next);
  next.catch(() => {}).finally(() => { if (chains.get(file) === next) chains.delete(file); });
  return next;
}

// Regroupe les écritures rapprochées (ex. plusieurs ajouts de suite) en une seule.
export function debouncedWriter(file, getData, ms = 400) {
  let timer = null;
  let waiting = [];
  const flush = () => {
    timer = null;
    const done = waiting; waiting = [];
    writeJSON(file, getData()).then(() => done.forEach((d) => d.resolve()), (e) => done.forEach((d) => d.reject(e)));
  };
  return {
    schedule() {
      return new Promise((resolve, reject) => {
        waiting.push({ resolve, reject });
        clearTimeout(timer);
        timer = setTimeout(flush, ms);
      });
    },
    now() { clearTimeout(timer); flush(); },
  };
}
