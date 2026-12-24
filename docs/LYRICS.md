# Paroles : les sources et leurs accès

Relevé le 15/12/2026 par de vrais appels réseau. Ce qui n'a pas pu être vérifié est marqué « non documenté ».

## Comment ça marche

1. Paroles locales d'abord (fichier `.lrc`, tags), sauf si une source a été choisie à la main pour ce titre.
2. Sinon `src/main/lyrics/manager.js` interroge les sources dans l'ordre : NetEase → LRCLIB (puis YouTube Music) → QQ Music → Kugou.
3. Il s'arrête dès qu'une correspondance sûre donne des paroles synchronisées. Le plus précis gagne ; à égalité, la source la mieux placée.
4. Une correspondance douteuse (sous 72 %) n'arrête pas la recherche : elle ne sert que si rien de mieux n'existe.
5. Chaque résultat est gardé par source dans le cache local (30 jours, 6 h pour « rien trouvé », jamais pour une panne).

Tout part du processus principal de Waver, sur l'ordinateur de l'utilisateur : pas de serveur à nous, pas de compte, pas
de clé. CORS ne s'applique pas dans ce processus ; aucune protection n'est désactivée.

| Nom dans Waver | Source | Fichier | Meilleur niveau obtenu |
|---|---|---|---|
| Droplet | NetEase Cloud Music | `src/main/lyrics/providers/netease.js` | mot à mot / syllabe (YRC) |
| Nimbus | LRCLIB, puis YouTube Music | `src/main/providers/lyrics-finder.js` | ligne |
| Drizzle | QQ Music | `src/main/lyrics/providers/qq.js` | ligne |
| Monsoon | Kugou | `src/main/lyrics/providers/kugou.js` | ligne |

QQ et Kugou partagent `providers/kit.js` (requêtes, décodage, lecture du LRC, déroulé de la recherche).

## Tableau technique

| | NetEase | QQ Music | Kugou | LRCLIB |
|---|---|---|---|---|
| Statut de l'accès | **non officiel**, observé | **non officiel**, observé | **non officiel**, observé | **officiel**, API publique documentée |
| Recherche | `POST music.163.com/api/cloudsearch/pc` | `GET c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg`, puis `GET c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg` (durées) | `GET mobiles.kugou.com/api/v3/search/song` | `GET lrclib.net/api/get`, `/api/search` |
| Paroles | `GET music.163.com/api/song/lyric/v1` | `POST u.y.qq.com/cgi-bin/musicu.fcg` (`GetPlayLyricInfo`) | `GET lyrics.kugou.com/search`, puis `/download?fmt=lrc` | dans la même réponse |
| Format utilisé | YRC, sinon LRC | LRC | LRC | LRC |
| Format mot à mot | YRC, en clair | QRC, **chiffré** : non utilisé | KRC, **chiffré** : non utilisé | aucun |
| En-têtes envoyés | User-Agent de Waver, Referer | User-Agent de Waver | User-Agent de Waver | User-Agent de Waver |
| Authentification | aucune | aucune | aucune (`accesskey` donnée par la recherche) | aucune |
| Décodage | aucun (JSON) | base64 → UTF-8 | base64 → UTF-8, BOM retiré | aucun (JSON) |
| Limites de requêtes | non documentées ; codes -460 / -462 | non documentées ; aucune rencontrée | non documentées ; aucune rencontrée | aucune rencontrée |
| CORS (`Access-Control-Allow-Origin`) | absent | absent | absent ; `acsing.kugou.com` pour les paroles | `*` |

Les accès non officiels peuvent changer ou fermer sans prévenir. Dans ce cas la source répond par une erreur et les
autres continuent.

### QRC et KRC

- **QRC (QQ)** : avec `qrc=1`, la réponse est chiffrée, même en demandant `crypt=0`.
- **KRC (Kugou)** : avec `fmt=krc`, le contenu commence par `krc18` puis est chiffré.

Ce n'est pas un simple encodage : les lire demande une clé extraite des applications officielles. Waver ne le fait pas.
Si un service renvoyait un jour ces formats sans qu'on les demande, la source répond `UNSUPPORTED_FORMAT`.

Waver ne fabrique jamais de minutage par mot à partir d'une ligne : `words` reste vide pour QQ et Kugou.

### Adresses écartées

| Adresse | Constat |
|---|---|
| QQ `search_for_qq_cp`, `client_search_cp` | HTTP 500 |
| QQ `DoSearchForQQMusicDesktop` / `Lite` / `Mobile` | code 0, liste vide |
| Kugou `mobilecdn.kugou.com` | certificat HTTPS au mauvais nom |
| Kugou `songsearch.kugou.com` | liste vide |
| NetEase `/api/search/get/web` | réponse chiffrée |

### Limites constatées

- **QQ** : la recherche rapide rend 4 morceaux au plus et supporte mal les accents. « Señorita » (Shawn Mendes) n'y est pas trouvé.
- **QQ et Kugou** : les gros mots peuvent être masqués (`****`), NetEase aussi sur certains titres.
- **Kugou** : des versions viennent d'utilisateurs. Elles sont revérifiées (titre, artiste, durée), les officielles d'abord.

## Correspondance

`matcher.js` note chaque candidat : titre 45 %, artiste 35 %, durée 20 %. Accepté à partir de 0,72, refusé si la durée
diffère de plus de 25 s. Deux morceaux différents à moins de 0,04 l'un de l'autre : `AMBIGUOUS_MATCH`, rien n'est affiché.
Ces seuils se règlent avec l'option `match` de chaque source.

## Erreurs

| Code | Sens | En cache |
|---|---|---|
| `NETWORK_ERROR` | pas de réseau, délai dépassé (8 s, une nouvelle tentative) | non |
| `PROVIDER_UNAVAILABLE` | le service répond par une erreur | non |
| `RATE_LIMITED` | trop de requêtes : pause d'une minute | non |
| `AUTH_REQUIRED` | le service demande un compte : on n'insiste pas | 6 h |
| `TRACK_NOT_FOUND` / `AMBIGUOUS_MATCH` | aucun morceau assez sûr | 6 h |
| `LYRICS_NOT_AVAILABLE` | morceau trouvé, sans paroles ou instrumental | 6 h |
| `DECODING_ERROR` | base64 ou texte abîmé | 6 h |
| `PARSING_ERROR` / `UNSUPPORTED_FORMAT` | réponse illisible, ou format chiffré | 6 h |
| `CORS_ERROR` | prévu par le contrat ; ne peut pas arriver dans le processus principal | — |

## Tests

- `npm run test:lyrics` : tests unitaires, sans réseau.
- `npm run test:lyrics:live` : NetEase en conditions réelles.
- `npm run test:lyrics:compare` : les quatre sources sur les mêmes titres. N'affiche jamais le texte des paroles.

## Ajouter une source

Écrire un fichier dans `providers/` avec `{ id, find(want, { signal }) }`, l'ajouter à la liste et à `order` dans
`src/main/index.js`, puis lui donner un nom dans `NAMES` (`src/renderer/shell/stage.js`).
