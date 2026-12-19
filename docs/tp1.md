# TP1 — Domaine, Elo et API REST

::: info En bref
**Durée** : 1h30 · **Briques réutilisées** : TD1 (`computeElo`, squelette TS/ESM), TD2 (Fastify,
TypeBox, routes → services → repositories) · **Jalon** : le client affiche le classement ;
`pnpm verify tp1` vert.
:::

## Objectifs

- Prendre en main le dépôt : scripts, `verify`, client, faux serveur.
- Écrire le **modèle de domaine** et le calcul d'**Elo en 1v1 et en 2v2**.
- Exposer une **API REST** conforme au [contrat OpenAPI](./contrat/openapi.yaml) (`docs/contrat/openapi.yaml`), avec un
  repository **en mémoire** (la base de données arrive au TP2).

## Étape 0 — Prise en main (10 min)

```bash
pnpm install
pnpm verify tp1      # tout est ❌ : c'est normal
pnpm mock            # faux serveur conforme au contrat, sur le port 3000
pnpm client          # client web sur http://localhost:8080
```

Jouez quelques minutes avec le client branché sur le **faux serveur** (`pnpm mock`, voir
[Outils](./outils)) : c'est le comportement que votre serveur devra reproduire. Arrêtez ensuite le
mock : à partir de maintenant, le port 3000 est à vous (`pnpm dev`).

Parcourez `src/` : `domain/types.ts` contient les types imposés, les autres fichiers des **stubs**
(`throw new Error('TODO(TP1): …')`). Ne changez pas les signatures fournies.

## Étape 1 — Elo (15 min)

Dans `src/domain/elo.ts`, reprenez `expectedScore` et `computeElo` de votre **TD1**, puis écrivez
`computeTeamElo(teamA, teamB, scoreA, k = 32)` : voir [Règles métier §2](./regles-metier#_2-elo).

Vérifiez sur l'exemple chiffré du 2v2 : A = {1500, 1700}, B = {1300, 1500}, B gagne → chaque joueur
de A perd 24 points, chaque joueur de B en gagne 24.

::: tip Indice
Une seule variation, arrondie une seule fois, appliquée à toute l'équipe. Ne calculez pas une
variation par joueur.
:::

## Étape 2 — Architecture (15 min)

Organisez le serveur **en couches**, comme au TD2 :

```
routes/         HTTP : schémas TypeBox, codes de statut, format de réponse
  └─► services/       règles métier (validation d'un match, unicité…)
        └─► repositories/   accès aux données (interface + implémentation en mémoire)
```

- Définissez des **interfaces** de repositories **asynchrones** (`Promise`), pour pouvoir brancher
  SQLite au TP2 sans toucher aux services.
- Écrivez les implémentations **en mémoire** (`Map`, `crypto.randomUUID()`).
- Créez des **erreurs métier** (`NotFoundError`, `ConflictError`, `ValidationError`…) et un
  `setErrorHandler` qui produit **toujours** le format unique :

```json
{ "error": { "code": "NOT_FOUND", "message": "Joueur introuvable" } }
```

`buildApp(options?)` (dans `src/app.ts`) construit l'application **sans écouter**. Il enregistre déjà
`@fastify/cors` et `@fastify/websocket` : gardez-les. Instanciez vos repositories et services
**dans** `buildApp` (deux appels à `buildApp` = deux applications indépendantes).

## Étape 3 — Routes joueurs et classement (25 min)

| Route | Réponse |
|---|---|
| `POST /players` `{ name }` | `201 Player` (Elo 1200, compteurs à 0) ; `400 VALIDATION` ; `409 CONFLICT` |
| `GET /players/:id` | `200 Player` ; `404 NOT_FOUND` |
| `GET /leaderboard?page=1&pageSize=20` | `200 Page<LeaderboardEntry>` (`pageSize` ≤ 100) |

`LeaderboardEntry = { rank, id, name, elo, wins, losses, draws }`, trié par Elo décroissant puis nom
croissant ; `rank` tient compte de la page. Le nom : 2 à 20 caractères parmi `a-z A-Z 0-9 _ -`.

Utilisez des **schémas TypeBox** pour `body`, `params`, `querystring` **et les réponses** : Fastify
valide les entrées et sérialise les sorties (un champ absent du schéma de réponse n'est pas envoyé).

## Étape 4 — Matchs et historique (25 min)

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

## Jalon

```bash
pnpm verify tp1
pnpm typecheck && pnpm lint
```

Puis lancez `pnpm dev` et `pnpm client` : créez quelques joueurs depuis le client, saisissez des
matchs avec `curl` ou l'extension REST de votre éditeur, et vérifiez que le classement s'affiche.

## Pièges classiques

- **Oublier `await`** devant un appel de repository : la route renvoie `{}` (une promesse sérialisée).
- **État global** (une `Map` en variable de module) : deux `buildApp()` partagent alors leurs données,
  et les tests interfèrent entre eux.
- Calculer l'Elo du 2v2 joueur par joueur au lieu d'utiliser la moyenne d'équipe.
- Laisser Fastify renvoyer son propre format d'erreur (`{ statusCode, error, message }`) pour les
  erreurs de validation ou les routes inconnues : pensez aussi à `setNotFoundHandler`.
- Trier le classement avec `localeCompare` : SQLite (TP2) compare les noms octet par octet ;
  utilisez une comparaison simple (`a < b`) pour obtenir le même ordre.

## Bonus

- Écrire dès maintenant quelques tests `node:test` (Elo, `app.inject`) dans `test/` : ils seront
  exigés au TP2.
- `GET /players?name=…` pour retrouver un joueur par son nom.
- Valeur d'incertitude à la Glicko (un nouveau joueur bouge beaucoup, un vétéran peu) — à garder
  derrière une option pour ne pas casser les règles imposées.
