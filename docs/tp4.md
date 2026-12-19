# TP4 — Ready check et temps réel

::: info En bref
**Durée** : 1h30, sans marge : lisez l'énoncé **avant** la séance · **Briques réutilisées** : TD4
(`EventEmitter`, ready check, connexions WebSocket, helper SSE), TP1 (moteur), TP3 (transaction) ·
**Jalon** : le client fonctionne dans plusieurs navigateurs ; le simulateur tourne avec 200 bots ;
`pnpm verify tp4` vert.
:::

## Objectifs

- Terminer le moteur du TP1 : **ready check**, résultats et déconnexions.
- Le brancher sur un **WebSocket** joueur et deux flux **SSE**.
- Gérer proprement les **déconnexions** et le **remplacement** de connexion.
- Enregistrer les résultats en base (transaction du TP3).

Le format exact de chaque message est fixé par le
[protocole temps réel](./contrat/protocole-temps-reel) : lisez-le en entier avant de coder.

::: tip Pour vous répartir le travail
Dans un binôme, l'un peut commencer par le moteur (étapes 1 et 2) et l'autre par les flux SSE (étapes
3 et 5), qui n'ont pas besoin du ready check. Faites ensuite le WebSocket ensemble.
:::

## Étape 1 — Ready check (20 min)

Au TP1, votre moteur s'arrête à `match:found`. À la formation d'un match, lancez maintenant un
`setTimeout(readyCheckMs)`, puis écrivez `accept` et `decline`. C'est le ready check du **TD4**, avec en
plus la remise en file et les pénalités ([Règles métier §5](./regles-metier#_5-ready-check)).

```mermaid
sequenceDiagram
    participant M as Moteur
    participant A as Alice
    participant B as Bob
    M-->>A: match:found
    M-->>B: match:found
    A->>M: accept
    alt Bob accepte
        B->>M: accept
        M-->>A: match:started (timer annulé)
    else Bob refuse (ou se déconnecte)
        B->>M: decline
        M-->>A: match:cancelled — Alice remise en tête de file, Bob pénalisé
    else personne ne répond à temps
        Note over M: timer expiré → match:cancelled (timedOut)
    end
```

Points délicats :

- **annuler le timer** dès que le sort du match est fixé (sinon : annulation fantôme 10 s plus tard) ;
- un joueur **remis en file** garde sa **date d'entrée d'origine** (il passe donc devant les
  nouveaux) ; il faut l'insérer à sa place, pas à la fin ;
- la pénalité n'a pas besoin de timer : comparez `Date.now()` à la date de fin quand on vous
  interroge. `joinQueue` lève désormais `PENALIZED` ;
- `stop()` doit aussi annuler les timers des matchs en cours.

## Étape 2 — Résultats et déconnexions (15 min)

`report(matchId, playerId, result)` : quand tous ont déclaré, `match:finished` ou `match:disputed`
([§6](./regles-metier#_6-resultat)). Démarrez aussi, à `match:started`, un timer `reportTimeoutMs` :
s'il expire avant toutes les déclarations, le match est **contesté**.

`disconnect(playerId)` : voir [§7](./regles-metier#_7-deconnexions).

## Étape 3 — Le moteur dans l'application (10 min)

- `buildApp` crée **un** moteur (`new MatchmakingEngine(options.engine)`) et l'expose sous
  `app.engine` (`app.decorate`). Il le démarre quand l'application est prête (`onReady`) et l'arrête à la fermeture.
- `buildApp` crée aussi un **bus d'événements** (`EventEmitter`), exposé sous `app.bus`, qui émet
  **`match:recorded`** (payload : le `MatchRecord`) après **chaque** match enregistré (`POST /matches`,
  match terminé ou contesté).
- À `match:finished` : enregistrez le match (même `id` que le moteur) avec la transaction du TP3.
  À `match:disputed` : enregistrez un match `disputed` (`scoreA: null`, Elo inchangés,
  `disputes + 1`).

## Étape 4 — WebSocket `/ws` (30 min)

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

## Étape 5 — SSE (15 min)

| Route | Événement | Quand |
|---|---|---|
| `GET /events/leaderboard` | `leaderboard` : top 20 (`LeaderboardEntry[]`) | à la connexion, puis à chaque `match:recorded` |
| `GET /events/queue` | `queue` : `engine.getQueueStats()` | à la connexion, puis toutes les secondes |

Reprenez le helper SSE du TD4. Deux exigences vérifiées :

- **nettoyage** : à la déconnexion du client, retirez le listener du bus (`app.bus.off`) et arrêtez
  les `setInterval` (stats et heartbeat). La vérification compte les listeners et les timers actifs ;
- **CORS** : si vous écrivez les en-têtes vous-même sur `reply.raw`, reprenez ceux déjà posés par
  `@fastify/cors` (`reply.getHeaders()`), sinon le navigateur bloque le flux.

Ouvrez ensuite le dashboard du TP2 (`pnpm client`, http://localhost:8080/#/spectateur) sur **votre**
serveur : s'il reste vide alors qu'il fonctionnait avec `pnpm mock`, l'erreur est côté serveur.

## À terminer chez vous — Tests du moteur avec horloge simulée

```ts
import { it } from 'node:test';

it('le ready check expire', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 });
  const engine = new MatchmakingEngine();
  t.after(() => engine.stop());
  // … joinQueue, await engine.tick(), puis t.mock.timers.tick(10_000)
});
```

Écrivez au moins les scénarios : attente longue (tolérance), refus, expiration, joueur qui quitte
la file, résultat contesté.

## Jalon

```bash
pnpm verify tp4
pnpm test
pnpm dev                                   # terminal 1
pnpm client                                # terminal 2 : ouvrez 2 navigateurs
pnpm bots -- --count 200 --duration 60     # terminal 3 : voir docs/outils.md
```

Avec les bots, la **corrélation de Spearman** entre niveau caché et Elo doit monter au fil des
minutes : c'est la preuve que votre matchmaking et votre Elo fonctionnent.

## Pièges classiques

- Oublier `clearTimeout` : le match est « annulé » alors qu'il est déjà terminé.
- Remettre en file **tous** les participants après un refus, fautif compris.
- Compter les acceptations avec un nombre : une double acceptation fausse le compte. Un `Set`, non.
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
