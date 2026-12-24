// Fichier compagnon d'un titre (métadonnées) : « <fichier>.waver.json », ou « .rain.json » s'il date d'avant le
// changement de nom. Sans dépendance : les tests hors ligne l'importent sans node_modules.
import fsp from 'node:fs/promises';

export const sideFile = (file) => `${file}.waver.json`;
export const oldSideFile = (file) => `${file}.rain.json`;
export async function readSide(file) {
  const text = await fsp.readFile(sideFile(file), 'utf8').catch(() => fsp.readFile(oldSideFile(file), 'utf8'));
  return JSON.parse(text);
}
