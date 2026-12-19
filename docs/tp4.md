# TP4 — Temps réel : WebSocket et SSE

::: info En bref
**Durée** : 1h30 (dont ~30 min de dashboard React) · **Brique réutilisée** : TD4 (gestion des
connexions WebSocket, helper SSE, nettoyage des listeners) · **Jalon** : le client fonctionne dans
plusieurs navigateurs ; le simulateur tourne avec 200 bots ; `pnpm verify tp4` vert.
:::

## Objectifs

- Brancher le moteur du TP3 sur un **WebSocket** joueur et deux flux **SSE**.
- Gérer proprement les **déconnexions** et le **remplacement** de connexion.
- Enregistrer les résultats en base (transaction du TP2).
- Commencer le **dashboard spectateur** en React.

Le format exact de chaque message est fixé par le
[protocole temps réel](./contrat/protocole-temps-reel) : lisez-le en entier avant de coder.

## Étape 1 — Le moteur dans l'application (10 min)

- `buildApp` crée **un** moteur (`new MatchmakingEngine(options.engine)`) et l'expose sous
  `app.engine` (`app.decorate`). Il le démarre quand l'application est prête (`onReady`) et l'arrête à la fermeture.
- `buildApp` crée aussi un **bus d'événements** (`EventEmitter`), exposé sous `app.bus`, qui émet
  **`match:recorded`** (payload : le `MatchRecord`) après **chaque** match enregistré (`POST /matches`,
  match terminé ou contesté).
- À `match:finished` : enregistrez le match (même `id` que le moteur) avec la transaction du TP2.
  À `match:disputed` : enregistrez un match `disputed` (`scoreA: null`, Elo inchangés,
  `disputes + 1`).

## Étape 2 — WebSocket `/ws` (30 min)

::: warning Identification provisoire
Au TP4, le client s'identifie par **`/ws?playerId=<id>`**. N'importe qui peut donc se faire passer
pour n'importe qui : c'est volontaire et **provisoire**. Au TP6, ce paramètre est **refusé** et
remplacé par un JWT (`/ws?token=…`) vérifié au moment de la connexion. Isolez dès maintenant
l'identification dans une fonction, pour n'avoir qu'elle à remplacer.
:::

```
client                      serveur                                  moteur
  │ ws://…/ws?playerId=p1      │                                         │
  │───────────────────────────►│ joueur connu ? sinon close(4404)        │
  │◄─── welcome { player } ────│ connexions.set(p1, socket)              │
  │ { type: 'queue:join' } ───►│ valider le message ────────────────────►│ joinQueue
  │◄── queue:joined ───────────│◄────────────────── événement queue:joined │
```

1. **Connexion** : joueur absent ou inconnu → fermeture **4404**. Sinon `welcome { player }`.
2. **Une seule connexion par joueur** : une `Map<playerId, socket>`. Une nouvelle connexion du même
   joueur **remplace** l'ancienne, fermée avec le code **4000**.
3. **Messages client** : `JSON.parse` dans un `try`, validation par un schéma (union TypeBox) →
   sinon `{ type: 'error', code: 'VALIDATION' }` à l'émetteur seulement. Les `EngineError` deviennent
   `{ type: 'error', code, message }`.
4. **Événements du moteur → messages** aux participants concernés (`queue:joined`, `queue:left`,
   `match:found` avec des `PlayerSummary` et `yourTeam`, `match:started`, `match:cancelled` avec
   `requeued` et `penaltyUntil`, `match:finished` avec `result`, `eloBefore`, `eloAfter`,
   `match:disputed`).
5. **Déconnexion** (`close`) → `engine.disconnect(playerId)`… **sauf** si cette connexion a été
   remplacée : sinon, le joueur qui vient d'ouvrir un second onglet serait sorti de la file.

::: tip Ordre des messages
Certains traitements sont asynchrones (lire les noms des joueurs, écrire en base). Si chacun part
« dans son coin », les messages peuvent arriver dans le désordre (un `match:cancelled` avant le
`match:found`). Traitez les événements du moteur **dans l'ordre**, par exemple en les chaînant dans
une file de promesses.
:::

## Étape 3 — SSE (15 min)

| Route | Événement | Quand |
|---|---|---|
| `GET /events/leaderboard` | `leaderboard` : top 20 (`LeaderboardEntry[]`) | à la connexion, puis à chaque `match:recorded` |
| `GET /events/queue` | `queue` : `engine.getQueueStats()` | à la connexion, puis toutes les secondes |

Reprenez le helper SSE du TD4. Deux exigences vérifiées :

- **nettoyage** : à la déconnexion du client, retirez le listener du bus (`app.bus.off`) et arrêtez
  les `setInterval` (stats et heartbeat). La vérification compte les listeners et les timers actifs ;
- **CORS** : si vous écrivez les en-têtes vous-même sur `reply.raw`, reprenez ceux déjà posés par
  `@fastify/cors` (`reply.getHeaders()`), sinon le navigateur bloque le flux.

## Étape 4 — Dashboard spectateur, partie 1 (30 min)

Suivez [Dashboard spectateur (React)](./dashboard-react), **section « TP4 — brancher les flux »** :
hook `useLiveLeaderboard` (classement en direct), `useQueueStats`, puis les composants d'affichage.
C'est aussi le meilleur test de vos routes SSE : comparez avec `pnpm mock`.

```bash
pnpm client              # http://localhost:8080/#/spectateur
pnpm verify:dashboard    # vérification du dashboard
```

## Jalon

```bash
pnpm verify tp4
pnpm dev                                   # terminal 1
pnpm client                                # terminal 2 : ouvrez 2 navigateurs
pnpm bots -- --count 200 --duration 60     # terminal 3 : voir docs/outils.md
```

Avec les bots, la **corrélation de Spearman** entre niveau caché et Elo doit monter au fil des
minutes : c'est la preuve que votre matchmaking et votre Elo fonctionnent.

## Pièges classiques

- Appeler `engine.disconnect` à la fermeture d'une connexion **remplacée**.
- Oublier `bus.off` ou `clearInterval` à la déconnexion d'un client SSE : fuite mémoire (Node finit
  par afficher `MaxListenersExceededWarning`).
- `app.close()` qui ne se termine jamais : les connexions WebSocket et SSE ouvertes empêchent le
  serveur HTTP de se fermer. Fermez-les vous-mêmes (hook `preClose`).
- Envoyer sur une socket fermée (`readyState !== OPEN`).
- Lire l'Elo du joueur au moment de la connexion et l'utiliser pour `joinQueue` des heures plus tard.

## Bonus

- Reconnexion automatique côté client et reprise d'un ready check en cours (renvoyer le
  `match:found` à la nouvelle connexion).
- Statistiques de file par tranche d'Elo dans le flux `/events/queue` (champ supplémentaire, sans
  casser la forme imposée).
- Limiter la fréquence du flux classement (au plus un envoi toutes les 500 ms) quand 200 bots
  terminent des matchs en rafale.
