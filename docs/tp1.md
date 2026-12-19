# TP1 — Domaine, Elo et file d'attente

::: info En bref
**Durée** : 1h30, dont 15 min de marge pour l'installation · **Briques réutilisées** : TD1
(`computeElo`, squelette TS/ESM, timers) · **Jalon** : votre moteur forme des matchs équilibrés ;
`pnpm verify tp1` vert.
:::

## Objectifs

- Prendre en main le dépôt : scripts, `verify`, client, faux serveur.
- Écrire le calcul d'**Elo en 1v1 et en 2v2**.
- Commencer le cœur d'Arena : le **moteur de matchmaking**, avec sa file d'attente et son *tick*.

Tout se fait en **TypeScript pur** : aucune route, aucune base, aucun réseau. L'API arrive au TP2, la
base de données au TP3 et le temps réel au TP4.

## Étape 0 — Prise en main (10 min)

```bash
pnpm install
pnpm verify tp1      # tout est ❌ : c'est normal
pnpm mock            # faux serveur conforme au contrat, sur le port 3000
pnpm client          # client web sur http://localhost:8080
```

Jouez quelques minutes avec le client branché sur le **faux serveur** (`pnpm mock`, voir
[Outils](./outils)) : c'est le comportement que votre serveur devra reproduire à la fin du TP4.

Parcourez `src/` : `domain/types.ts` contient les types imposés, les autres fichiers des **stubs**
(`throw new Error('TODO(TP1): …')`). Ne changez pas les signatures fournies, et laissez pour plus tard
les `TODO` des autres TP.

## Étape 1 — Elo (15 min)

Dans `src/domain/elo.ts`, reprenez `expectedScore` et `computeElo` de votre **TD1**, puis écrivez
`computeTeamElo(teamA, teamB, scoreA, k = 32)` : voir [Règles métier §2](./regles-metier#_2-elo).

Vérifiez sur l'exemple chiffré du 2v2 : A = {1500, 1700}, B = {1300, 1500}, B gagne → chaque joueur
de A perd 24 points, chaque joueur de B en gagne 24.

::: tip Indice
Une seule variation, arrondie une seule fois, appliquée à toute l'équipe. Ne calculez pas une
variation par joueur.
:::

## Étape 2 — Le moteur et ses événements (5 min)

Ouvrez `src/engine/matchmaking-engine.ts`. Le moteur ne manipule que des identifiants de joueurs et des
Elo. Il prévient le reste du programme en **émettant des événements** :

```
     joinQueue / leaveQueue              tick() toutes les tickMs
              │                                    │
              ▼                                    ▼
       ┌─────────────────── MatchmakingEngine ───────────────────┐
       └──────────────────────────┬──────────────────────────────┘
                 queue:joined · queue:left · match:found
```

La classe hérite d'`EventEmitter`. Deux méthodes suffisent aujourd'hui :

```ts
engine.on('match:found', (m) => console.log(m.matchId)); // s'abonner, depuis l'extérieur
this.emit('queue:joined', { playerId, mode });           // prévenir, depuis le moteur
```

`emit` est **synchrone** : les abonnés s'exécutent tout de suite, avant la ligne suivante. Mettez donc
votre état à jour **avant** d'émettre. Le TD4 reviendra en détail sur les événements.

Le fichier fourni contient `EngineError`, `EngineOptions` et `DEFAULT_ENGINE_OPTIONS`. Vous pouvez
découper votre code en plusieurs fichiers dans `src/engine/`.

## Étape 3 — État et file d'attente (20 min)

Choisissez vos structures de données. Il faut pouvoir, rapidement :

- savoir si un joueur est en file, dans quelle file, depuis quand ;
- parcourir une file **dans l'ordre d'arrivée** ;
- retrouver le match d'un joueur, et les participants d'un match.

Implémentez `joinQueue`, `leaveQueue`, `getPlayerState`, `getQueueStats` et les événements
`queue:joined` / `queue:left`. Les erreurs sont des `EngineError` avec un `code`
(`ALREADY_IN_QUEUE`, `IN_MATCH`, `NOT_IN_QUEUE`). Les pénalités (`PENALIZED`) arrivent au TP4.
Les règles sont dans [Règles métier §3](./regles-metier#_3-file-d-attente).

::: tip Le temps
Utilisez **uniquement** `Date.now()`, `setTimeout` et `setInterval` : les tests les remplacent par une
horloge simulée (`mock.timers`). Pas de `performance.now()` ni de `new Date()` pour mesurer l'attente.
:::

## Étape 4 — Le tick (25 min)

`tick()` forme les matchs de chaque file selon [§4 des règles](./regles-metier#_4-le-tick-former-les-matchs) :
pivot = plus ancien non apparié, tolérance **du pivot**, plus proche en Elo, égalité → plus ancien,
3 partenaires en 2v2 puis équipes `{a, d}` contre `{b, c}`.

Conseil : écrivez l'algorithme comme une **fonction pure** (entrée : la liste ordonnée des joueurs en
file et l'heure ; sortie : les groupes formés), testable seule. Vous la réutiliserez telle quelle
dans un worker au TP5.

`tick()` renvoie une `Promise` (le calcul deviendra asynchrone au TP5) ; `start()` l'appelle toutes
les `tickMs` avec `setInterval`, `stop()` arrête cet intervalle.

À la formation d'un match, dans cet ordre :

1. retirez les joueurs de la file et enregistrez le match : `getPlayerState` renvoie alors `ready_check` ;
2. émettez `queue:left` (raison `matched`) pour chaque joueur ;
3. émettez `match:found` `{ matchId, mode, teamA, teamB, expiresAt }`, avec
   `expiresAt = Date.now() + readyCheckMs`.

On s'arrête là aujourd'hui. Accepter, refuser et déclarer un résultat viendront au TP4 : laissez
`accept`, `decline`, `report` et `disconnect` en `TODO(TP4)`.

## Jalon

```bash
pnpm verify tp1
pnpm typecheck && pnpm lint
```

## Pièges classiques

- Calculer l'Elo du 2v2 joueur par joueur au lieu d'utiliser la moyenne d'équipe.
- Retirer un élément d'un tableau **pendant** qu'on le parcourt (indices décalés, joueurs sautés).
- Utiliser la tolérance du **candidat** au lieu de celle du pivot.
- Émettre `match:found` **avant** d'avoir mis à jour l'état : un abonné qui appelle `getPlayerState`
  pendant l'`emit` voit un état incohérent.
- Oublier `clearInterval` dans `stop()` : le process ne se termine plus.

## Bonus

- Écrire dès maintenant quelques tests `node:test` (Elo, fonction d'appariement) dans `test/` : ils
  seront exigés au TP3.
- Statistiques par tranche d'Elo (`< 1200`, `1200–1600`, `> 1600`), dans une méthode séparée, sans
  changer la forme imposée de `getQueueStats`.
- **Groupes** : deux amis entrent ensemble en 2v2 et sont équilibrés face à deux joueurs solo.
- Optimiser l'appariement (tri par Elo + recherche dichotomique) en gardant exactement les mêmes
  résultats que l'algorithme de référence : prouvez-le par un test comparatif sur des files aléatoires.
