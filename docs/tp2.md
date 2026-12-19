# TP2 — API REST et dashboard React

::: info En bref
**Durée** : 1h30 (dont ~30 min de dashboard React) · **Briques réutilisées** : TD2 (Fastify, TypeBox,
routes → services → repositories), TP1 (`computeTeamElo`) · **Jalon** : le client affiche votre
classement ; `pnpm verify tp2` vert.
:::

## Objectifs

- Exposer une **API REST** conforme au [contrat OpenAPI](./contrat/openapi.yaml) (`docs/contrat/openapi.yaml`), avec un
  repository **en mémoire** (la base de données arrive au TP3).
- Commencer le **dashboard spectateur** en React, branché sur le **faux serveur**.

Le moteur du TP1 ne sert pas aujourd'hui : il sera relié au serveur au TP4.

## Étape 1 — Architecture (15 min)

Organisez le serveur **en couches**, comme au TD2 :

```
routes/         HTTP : schémas TypeBox, codes de statut, format de réponse
  └─► services/       règles métier (validation d'un match, unicité…)
        └─► repositories/   accès aux données (interface + implémentation en mémoire)
```

- Définissez des **interfaces** de repositories **asynchrones** (`Promise`), pour pouvoir brancher
  SQLite au TP3 sans toucher aux services.
- Écrivez les implémentations **en mémoire** (`Map`, `crypto.randomUUID()`).
- Créez des **erreurs métier** (`NotFoundError`, `ConflictError`, `ValidationError`…) et un
  `setErrorHandler` qui produit **toujours** le format unique :

```json
{ "error": { "code": "NOT_FOUND", "message": "Joueur introuvable" } }
```

`buildApp(options?)` (dans `src/app.ts`) construit l'application **sans écouter**. Il enregistre déjà
`@fastify/cors` et `@fastify/websocket` : gardez-les. Instanciez vos repositories et services
**dans** `buildApp` (deux appels à `buildApp` = deux applications indépendantes).

## Étape 2 — Routes joueurs et classement (20 min)

| Route | Réponse |
|---|---|
| `POST /players` `{ name }` | `201 Player` (Elo 1200, compteurs à 0) ; `400 VALIDATION` ; `409 CONFLICT` |
| `GET /players/:id` | `200 Player` ; `404 NOT_FOUND` |
| `GET /leaderboard?page=1&pageSize=20` | `200 Page<LeaderboardEntry>` (`pageSize` ≤ 100) |

`LeaderboardEntry = { rank, id, name, elo, wins, losses, draws }`, trié par Elo décroissant puis nom
croissant ; `rank` tient compte de la page. Le nom : 2 à 20 caractères parmi `a-z A-Z 0-9 _ -`.

Utilisez des **schémas TypeBox** pour `body`, `params`, `querystring` **et les réponses** : Fastify
valide les entrées et sérialise les sorties (un champ absent du schéma de réponse n'est pas envoyé).

## Étape 3 — Matchs et historique (25 min)

| Route | Réponse |
|---|---|
| `POST /matches` `{ mode, teamA, teamB, scoreA }` | `201 { match: MatchRecord }` |
| `GET /players/:id/matches` | `200 MatchRecord[]`, du plus récent au plus ancien |
| `GET /players/:id/elo-history` | `200 [{ at, elo }]`, point initial (création, 1200) inclus |

`POST /matches` est une saisie manuelle (outil d'administration) : les identifiants d'équipes sont
des **id de joueurs**. Validation :

- `mode` `1v1` ou `2v2`, taille des équipes cohérente (1 ou 2 joueurs chacune) → sinon `400` ;
- aucun joueur en double (ni dans une équipe, ni entre les deux) → `400` ;
- tous les joueurs existent → sinon `404` ;
- `scoreA` ∈ {0, 0.5, 1} → sinon `400`.

L'enregistrement met à jour l'Elo **et** les compteurs `wins` / `losses` / `draws` de chaque joueur.
Le `MatchRecord` contient `eloChanges` : `{ [playerId]: { before, after } }`.

::: warning Tout ou rien
Validez **tout** (existence des joueurs comprise) **avant** de modifier quoi que ce soit. Une requête
refusée ne doit laisser aucune trace.
:::

## Étape 4 — Dashboard spectateur, partie 1 (30 min)

Votre serveur n'a pas encore de flux SSE : il les aura au TP4. Développez donc le dashboard avec le
**faux serveur**, qui les fournit déjà. C'est une situation courante en entreprise : le front avance
à partir du contrat, sans attendre le back.

```bash
# Arrêtez d'abord pnpm dev : le faux serveur utilise aussi le port 3000.
pnpm mock                        # terminal 1
pnpm client                      # terminal 2 : http://localhost:8080/#/spectateur
pnpm bots -- --count 30          # terminal 3 : pour voir la page bouger
pnpm --dir client verify tp2     # vérification (sans serveur)
```

Suivez [Dashboard spectateur (React)](./dashboard-react), **section « TP2 — brancher les flux »** :
hooks `useLiveLeaderboard` et `useQueueStats`, puis les composants d'affichage.

::: tip Pour vous répartir le travail
Dans un binôme, l'un peut terminer l'étape 3 pendant que l'autre commence le dashboard. Échangez
ensuite vos explications : chacun doit savoir expliquer tout le code.
:::

## Jalon

```bash
pnpm verify tp2
pnpm --dir client verify tp2
pnpm typecheck && pnpm lint
```

Puis arrêtez le faux serveur et lancez `pnpm dev` et `pnpm client` : créez quelques joueurs depuis le
client, saisissez des matchs avec `curl` ou l'extension REST de votre éditeur, et vérifiez que le
classement s'affiche dans l'écran « Jouer ».

## Pièges classiques

- **Oublier `await`** devant un appel de repository : la route renvoie `{}` (une promesse sérialisée).
- **État global** (une `Map` en variable de module) : deux `buildApp()` partagent alors leurs données,
  et les tests interfèrent entre eux.
- Laisser Fastify renvoyer son propre format d'erreur (`{ statusCode, error, message }`) pour les
  erreurs de validation ou les routes inconnues : pensez aussi à `setNotFoundHandler`.
- Trier le classement avec `localeCompare` : SQLite (TP3) compare les noms octet par octet ;
  utilisez une comparaison simple (`a < b`) pour obtenir le même ordre.
- Oublier la fonction de nettoyage du `useEffect` : chaque passage sur la page ouvre une connexion SSE
  de plus.

## Bonus

- Écrire dès maintenant quelques tests d'intégration avec `app.inject` dans `test/` : ils seront exigés
  au TP3.
- `GET /players?name=…` pour retrouver un joueur par son nom.
- Valeur d'incertitude à la Glicko (un nouveau joueur bouge beaucoup, un vétéran peu) — à garder
  derrière une option pour ne pas casser les règles imposées.
