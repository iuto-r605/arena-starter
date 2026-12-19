# Outils fournis

Vous ne codez que le serveur (et le petit dashboard spectateur, voir [dashboard-react.md](./dashboard-react.md)).
Tout le reste est fourni pour tester votre travail :

| Outil | Commande | Rôle |
|---|---|---|
| Client web | `pnpm client` | Jouer à Arena dans le navigateur (http://localhost:8080) |
| Faux serveur | `pnpm mock` | Un serveur Arena **simpliste** pour essayer le client et les bots avant d'avoir le vôtre |
| Bots | `pnpm bots -- --count 200` | Des joueurs virtuels qui jouent en boucle, avec statistiques |
| Générateur d'historique | `pnpm generate:history -- --matches 500000 …` | Le CSV de 500 000 matchs du TP5 |

Tous les outils sont en TypeScript exécuté directement par Node 24 (`node tools/xxx.ts`), sans dépendance :
lisez-les, ce sont aussi des exemples (`fetch`, `WebSocket` natif, streams, `parseArgs`…).

> Avec pnpm, les options d'un script se passent après `--` : `pnpm bots -- --count 50`.
> Vous pouvez aussi lancer directement `node tools/bots.ts --count 50`.

---

## 1. Le faux serveur (`pnpm mock`)

```bash
pnpm mock                      # http://localhost:3000, sans authentification
node tools/mock-server.ts --auth --port 3001   # avec authentification (comme au TP6)
```

Options : `--port` (3000), `--auth` (désactivée), `--ready-check-ms` (10000), `--penalty-ms` (30000).

Il implémente **tout le contrat** ([openapi.yaml](./contrat/openapi.yaml) et
[protocole-temps-reel.md](./contrat/protocole-temps-reel.md)) en mémoire, pour que le client et les bots
fonctionnent dès la première séance. **Ce n'est pas la solution** :

- l'appariement est immédiat, dans l'ordre d'arrivée, **sans tolérance d'Elo** ni tick ;
- l'« Elo » est faux exprès (±16 fixe par match) ;
- tout tient dans un fichier, avec un état global et un WebSocket codé à la main ;
- en mode `--auth`, les mots de passe sont stockés en clair et le token n'est pas un JWT.

Il sert de **référence de format** : si le client marche avec le mock mais pas avec votre serveur, comparez
les messages (journal WebSocket du client, onglet Réseau du navigateur). Arrêtez-le avant de lancer votre
serveur (même port 3000).

---

## 2. Le client web (`pnpm client`)

```bash
pnpm install          # une fois (installe aussi les dépendances du client)
pnpm client           # serveur de dev Vite sur http://localhost:8080
```

Le client est une application React (dossier `client/`, voir [dashboard-react.md](./dashboard-react.md)).
Il vise par défaut `http://localhost:3000` ; pour une autre adresse, ajoutez `?api=` :
`http://localhost:8080/?api=http://localhost:3001`.

Votre serveur doit autoriser l'origine `http://localhost:8080` (CORS, déjà configuré dans `src/app.ts`).

### Écran « Jouer » (`#/`)

1. **Choisir un joueur** : créer un joueur (`POST /players`) ou reprendre un joueur du classement.
   Si l'API répond **404** sur `POST /players` (authentification active, TP6), le client passe en mode
   **Connexion** : inscription (`POST /auth/register`) ou connexion (`POST /auth/login`). Le token est gardé
   dans le `sessionStorage` de l'onglet, et le WebSocket se connecte avec `?token=` au lieu de `?playerId=`.
2. **File** : boutons « Jouer en 1v1 », « Jouer en 2v2 », puis « Quitter la file ».
3. **Match trouvé** : fenêtre avec les deux équipes, compte à rebours jusqu'à `expiresAt`,
   boutons **Accepter** / **Refuser**.
4. **Match en cours** : boutons **Victoire** / **Défaite** / **Nul**.
5. **Résultat** : Elo avant → après, ou « contesté », ou « annulé » (avec la pénalité éventuelle).
6. À droite : **stats de file** (SSE `/events/queue`) et **classement en direct** (SSE
   `/events/leaderboard`). Avant le TP4 (pas de SSE), le classement est relu toutes les 10 s via
   `GET /leaderboard` : le client affiche donc le classement dès le TP1.
7. En bas : le **journal WebSocket** (← reçu, → envoyé). C'est votre meilleur outil de débogage.

Le client se **reconnecte automatiquement** (1 s, 2 s, 4 s… jusqu'à 10 s) sauf après les fermetures `4000`
(un autre onglet a pris la connexion), `4401` (retour à l'écran de connexion) et `4404` (joueur inconnu).

**Jouer à plusieurs** : chaque onglet garde son propre joueur (`sessionStorage`). Ouvrez deux onglets, ou
un onglet et des bots.

### Écran « Spectateur » (`#/spectateur`)

Le dashboard en direct (file + classement avec variations d'Elo) : **c'est à vous de l'écrire**, voir
[dashboard-react.md](./dashboard-react.md).

---

## 3. Les bots (`pnpm bots`)

```bash
pnpm bots -- --count 200
pnpm bots -- --count 200 --cheaters 0.02 --decline 0.05 --duration 120
pnpm bots -- --count 50 --auth            # serveur avec authentification (TP6)
```

| Option | Défaut | Rôle |
|---|---|---|
| `--count` | 20 | Nombre de bots |
| `--api` | `http://localhost:3000` | Adresse du serveur |
| `--auth` | non | S'inscrire (`/auth/register`, ou `/auth/login` si le nom existe) et se connecter avec `?token=` |
| `--cheaters` | 0 | Proportion de tricheurs (0,02 = 2 %) : ils déclarent **toujours** `win` |
| `--decline` | 0 | Probabilité qu'un bot **refuse** un match proposé |
| `--duration` | 0 (illimité) | Arrêt automatique au bout de N secondes |
| `--prefix` | aléatoire | Préfixe des noms (`bk3f-0001`…). Par défaut il change à chaque lancement, pour éviter les conflits de noms (409) |
| `--seed` | aléatoire | Graine : même population de niveaux cachés d'un lancement à l'autre |

Ce que fait chaque bot :

- il reçoit un **niveau caché** tiré selon une loi normale N(1500, 300), que le serveur ignore ;
- il se connecte en WebSocket, entre en file **1v1 ou 2v2 au hasard** ;
- il accepte les matchs proposés (sauf avec la probabilité `--decline`) ;
- il « joue » 1 à 3 s, puis déclare le résultat. L'issue est tirée **une seule fois par match** à partir
  des niveaux cachés (probabilité de victoire façon Elo, 8 % de nuls) et partagée par tous les bots du match :
  des bots honnêtes déclarent donc toujours des résultats cohérents. Face à un humain, le bot utilise l'Elo
  de l'humain comme niveau ;
- il se remet en file après une pause de 1 à 3 s (pour rester sous la limite de 10 `queue:join` / 30 s
  du TP6). Après un refus, il attend la fin de sa pénalité ;
- il se reconnecte si la connexion tombe (sauf codes 4000, 4401, 4404) ;
- une erreur du serveur est comptée et affichée (une par seconde au plus) : les bots continuent.

**Ctrl+C** (ou la fin de `--duration`) arrête proprement : les bots en file la quittent, ceux en plein
match déclarent leur résultat, puis les connexions sont fermées et un dernier tableau est affiché.

### Lire les statistiques

Toutes les 5 s :

```
  Temps écoulé                │ 60 s
  Bots connectés              │ 200 / 200
  En file                     │ 23
  En ready check / en match   │ 12 / 141
  Matchs terminés             │ 1022 (+88 en 5 s)
  Matchs contestés            │ 37
  Matchs annulés              │ 51
  Attente moyenne en file     │ 1.84 s
  Spearman niveau caché / Elo │ 0.712 (n=200)
```

| Ligne | Ce qu'elle mesure | Ce qu'on attend |
|---|---|---|
| En file / ready check / en match | État des bots d'après les messages reçus | Des bots qui restent « en file » longtemps = appariement trop strict, ou tick arrêté |
| Matchs terminés | Matchs distincts reçus en `match:finished` | Doit augmenter régulièrement |
| Matchs contestés | `match:disputed` | ≈ 0 sans `--cheaters` ; avec des tricheurs, leurs matchs contre des joueurs honnêtes |
| Matchs annulés | `match:cancelled` | ≈ 0 sans `--decline` |
| Attente moyenne en file | De `queue:joined` à `match:found` | Quelques secondes ; elle augmente si la tolérance d'Elo s'élargit trop lentement |
| Spearman niveau caché / Elo | Corrélation de rang entre le vrai niveau des bots et leur Elo (lu via `GET /leaderboard`) | Doit **monter vers 1** au fil des matchs |

**La corrélation de Spearman** compare deux **classements** plutôt que deux valeurs : on trie les bots par
niveau caché, puis par Elo, et on mesure à quel point les deux ordres se ressemblent. Elle vaut 1 si les
deux ordres sont identiques, 0 s'il n'y a aucun lien, −1 s'ils sont inversés. Au départ tous les Elo valent
1200 : la corrélation n'est pas définie (« - »), puis elle grimpe au fil des matchs. Laissez tourner
quelques minutes : la tendance compte plus que la valeur exacte.

Une corrélation qui stagne près de 0, ou qui baisse, indique un problème : signe de la variation d'Elo
inversé, équipes mal formées en 2v2, déclarations comprises à l'envers, résultat attribué au mauvais joueur…
Avec le mock (±16 fixe, appariement sans tolérance), elle monte aussi, mais plus lentement : votre Elo
devrait faire mieux.

---

## 4. Le générateur d'historique (`pnpm generate:history`)

```bash
pnpm generate:history -- --matches 500000 --players 5000 --out data/history.csv --seed 42
```

| Option | Défaut | Rôle |
|---|---|---|
| `--matches` | 500000 | Nombre de matchs valides |
| `--players` | 5000 | Nombre de joueurs (`player_00001`…) |
| `--out` | `data/history.csv` | Fichier produit (dossiers créés au besoin) |
| `--seed` | 42 | Graine : même graine = même fichier, octet pour octet |
| `--invalid-rate` | 0.001 | Proportion de lignes invalides **ajoutées** (0,1 %) |
| `--start` | `2026-01-01T00:00:00Z` | Date du premier match |

Format (celui que lit `POST /admin/import`) :

```
playedAt,mode,teamA,teamB,scoreA
2026-01-01T00:00:05.049Z,1v1,player_00792,player_01255,0
2026-01-01T00:00:24.417Z,2v2,player_00621|player_04989,player_00042|player_03311,0.5
```

- dates **strictement croissantes** (1 à 30 s entre deux matchs) ; 70 % de 1v1, 30 % de 2v2 ;
- chaque joueur a un niveau caché N(1500, 300) et l'issue est tirée selon ces niveaux : après import, le
  haut du classement doit être occupé par les joueurs les plus forts ;
- environ 0,1 % de lignes **volontairement invalides**, toutes différentes : colonnes manquantes ou en trop,
  mode inconnu, score hors {0, 0.5, 1} ou non numérique, date invalide, équipe de mauvaise taille, même joueur
  des deux côtés, nom interdit. Votre import doit les compter dans `invalid` et continuer.

Le script lui-même est un **exemple de stream avec backpressure** (TD5) : il écrit ligne par ligne et,
quand `write()` renvoie `false`, il attend l'événement `'drain'`. La mémoire reste ainsi stable, quelle que
soit la taille du fichier (environ 75–80 Mo de RSS, que l'on produise 100 000 ou 500 000 matchs).
À la fin, il affiche le nombre d'attentes de `drain` et la mémoire maximale.

Pour importer le fichier dans votre serveur (TP5) :

```bash
curl -X POST -H "content-type: text/csv" --data-binary @data/history.csv http://localhost:3000/admin/import
```

(avec l'authentification : ajoutez `-H "authorization: Bearer <token>"`.)
