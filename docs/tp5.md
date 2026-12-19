# TP5 — Streams et worker threads

::: info En bref
**Durée** : 1h30 · **Brique réutilisée** : TD5 (parseur CSV en `Transform`, import par lots,
export en stream, `pairClosestInWorker`) · **Jalon** : import complet de 500 000 matchs sans faire
dériver le tick ; 5 000 joueurs en file sans bloquer l'API ; `pnpm verify tp5` vert.
:::

## Objectifs

- **Importer en stream** un historique de 500 000 matchs pour initialiser une saison.
- **Exporter** le classement en CSV, en stream.
- Déporter l'**appariement** d'une grande file dans un **worker thread**.
- Dans les trois cas : ne **jamais bloquer** la boucle d'événements (le tick et l'API doivent rester
  réactifs).

## Étape 0 — Générer un historique

```bash
pnpm generate:history -- --matches 500000 --players 5000 --out data/history.csv
```

Format (en-tête obligatoire), équipes séparées par `|` :

```csv
playedAt,mode,teamA,teamB,scoreA
2025-09-01T18:03:00.000Z,1v1,alice,bob,1
2025-09-01T18:04:00.000Z,2v2,carla|dan,eve|fred,0.5
```

## Étape 1 — Import en stream (35 min)

Écrivez une fonction d'import (par exemple `importHistory(source: Readable, db)`) puis :

- la route **`POST /admin/import`** (corps `text/csv`) → `200 { imported, invalid, players, durationMs }`
  (`players` = nombre de joueurs **créés** par l'import) ;
- la CLI **`node src/cli/import-history.ts <fichier>`** (base : variable `DB_PATH`, défaut
  `./data/arena.db`) — script `pnpm import:history`.

```
 corps HTTP / fichier ──► parseur CSV (Transform) ──► écriture par lots ──► SQLite
     (Readable)            ligne → objet            (Writable, 500–1000      (transaction
                           invalide → compteur        lignes / transaction)    par lot)
                     ◄──────────────── backpressure ────────────────
```

Règles :

- lignes traitées **dans l'ordre** du fichier ; joueurs inconnus créés (Elo 1200) ; Elo recalculés
  au fil de l'eau (TP2) ; compteurs `wins` / `losses` / `draws` et historique mis à jour ;
- ligne invalide (colonnes, date, mode, taille d'équipe, nom, doublon, score) → comptée dans
  `invalid` et ignorée ; ligne vide → ignorée ; **en-tête absent → `400 VALIDATION`** ;
- les lignes peuvent être **coupées entre deux chunks** (et finir par `\r\n`) ;
- en fin d'import, émettez un événement sur le bus pour que le flux SSE du classement se mette à jour.

::: tip Lire le corps sans le charger en mémoire
Par défaut, Fastify lit tout le corps (limite : 1 Mo). Déclarez un *content type parser* pour
`text/csv` qui **transmet le flux brut** de la requête au lieu de le lire :
`app.addContentTypeParser('text/csv', (request, payload, done) => done(null, payload))`.
`request.body` est alors un `Readable`.
:::

::: warning Ne pas bloquer
Une transaction de 500 000 lignes bloquerait le serveur plusieurs secondes : le tick ne tourne plus,
les ready checks expirent, les bots se déconnectent. Écrivez **par lots** courts, et rendez la main
à la boucle entre deux lots. La vérification mesure le plus long blocage pendant un import de 40 000
lignes (il doit rester sous 250 ms).
:::

## Étape 2 — Export du classement (10 min)

`GET /leaderboard.csv` → `text/csv`, colonnes `rank,name,elo`, tout le classement, **en stream** :
lisez les lignes avec `stmt.iterate()` et envoyez un `Readable` (`reply.send(stream)`), sans
construire la chaîne complète en mémoire.

## Étape 3 — Appariement dans un worker (35 min)

Quand une file compte plus de `workerThreshold` joueurs (500), `tick()` calcule l'appariement de
cette file dans un **worker thread** (reprenez `pairClosestInWorker` du TD5 et votre fonction pure
du TP1).

```
thread principal                               worker
tick() ── photo de la file ── postMessage ──►  findGroups(photo, now, options)
   │   (la boucle continue : API, timers, WS)        │
   ◄────────────── groupes ── message ───────────────┘
   └─ pour chaque groupe : tous ses joueurs sont-ils ENCORE en file ? sinon, on l'écarte
```

Les trois points délicats (tous vérifiés) :

1. **Concurrence** : pendant le calcul, des joueurs quittent la file, se déconnectent, ou en sortent
   puis y reviennent. Au retour du worker, écartez tout groupe dont un joueur n'est plus dans la file
   **avec la même entrée** qu'au moment de la photo. Les autres membres restent en file.
2. **Pas de chevauchement** : si un tick est encore en cours quand le suivant se déclenche, ne lancez
   pas un second calcul sur la même file (renvoyez la promesse en cours, ou sautez ce tick).
3. **Cycle de vie** : créer un worker coûte quelques dizaines de millisecondes ; gardez-en un et
   terminez-le dans `stop()`. Un worker qui plante ne doit pas tuer le moteur.

::: tip Le coût caché
Une fois les groupes reçus, retirer 5 000 joueurs d'un tableau un par un (`indexOf` + `splice`) est
lui-même en O(n²)… et bloque le thread principal. Retirez-les en une passe.
:::

## Jalon

```bash
pnpm verify tp5
pnpm dev
curl -X POST -H 'content-type: text/csv' --data-binary @data/history.csv http://localhost:3000/admin/import
pnpm bots -- --count 5000 --duration 60       # le client et l'API doivent rester fluides
```

## Pièges classiques

- `fs.readFile` ou `request.body` en chaîne : tout le fichier en mémoire (et 413 au-delà de 1 Mo).
- `pipeline` qui détruit la requête HTTP en cas d'erreur : impossible ensuite de répondre `400`.
- Oublier de gérer la dernière ligne (sans `\n` final) dans `flush`.
- Couper un caractère UTF-8 en deux entre deux chunks : utilisez un `StringDecoder` (ou
  `setEncoding('utf8')`).
- Utiliser le worker pour une file de 3 joueurs : le coût de l'aller-retour dépasse le gain.
- Attendre le worker (`await`), puis créer les matchs à partir de la **photo** sans revérifier l'état actuel.

## Bonus

- Barre de progression : l'import envoie des événements SSE `import` (lignes traitées).
- Comparer le temps d'import avec des lots de 100, 1 000 et 10 000 lignes, et le plus long blocage
  de la boucle pour chacun.
- Pool de workers et découpage d'une très grande file en tranches d'Elo.
