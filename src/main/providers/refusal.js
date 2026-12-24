// Titre que YouTube refuse de donner (réglé de son côté, réessayer n'y change rien) : 'age' réservé aux adultes
// connectés, 'region' bloqué dans ce pays, 'gone' indisponible, supprimé ou privé ; '' : panne passagère, on réessaiera
export function refusal(message) {
  const m = String(message || '');
  if (/confirm your age|age.restricted|inappropriate for some users/i.test(m)) return 'age';
  if (/in your country|from your location|geo.?restrict/i.test(m)) return 'region';
  if (/video (is )?unavailable|video is not available|private video|has been removed|no longer available|account.{0,40}terminated/i.test(m)) return 'gone';
  return '';
}
// Le même morceau a pu rester sur une autre page (album remis en ligne, sortie en single) : la chercher a un sens
export const replaceable = (message) => ['gone', 'region'].includes(refusal(message));
