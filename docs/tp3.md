# TP3 — Moteur de matchmaking

::: info En bref
**Durée** : 1h30 · **Briques réutilisées** : TD1 (event loop, timers), TD3 (tests), TD4
(`EventEmitter`, ready check, `mock.timers`) · **Jalon** : le moteur passe les scénarios fournis ;
`pnpm verify tp3` vert.
:::

## Objectifs

Écrire le cœur d'Arena : `src/engine/matchmaking-engine.ts`, en **TypeScript pur** — aucune route,
aucune base, aucun réseau. Le moteur ne manipule que des identifiants de joueurs et des Elo, et
communique par **événements**. Toutes les règles sont dans [Règles métier §3 à §7](./regles-metier#_3-file-d-attente).

```
           joinQueue / leaveQueue / accept / decline / report / disconnect
                                   │
                          ┌────────▼─────────┐  tick() toutes les tickMs
                          │ MatchmakingEngine │◄────────────── setInterval
                          └────────┬─────────┘
   queue:joined · queue:left · match:found · match:started · match:cancelled · match:finished · match:disputed
```

Le fichier fourni contient les **signatures imposées**, `EngineError`, `EngineOptions` et
`DEFAULT_ENGINE_OPTIONS`. Ne les modifiez pas : les TP suivants et les vérifications en dépendent.
Vous pouvez découper votre code en plusieurs fichiers dans `src/engine/`.

## Étape 1 — État et file d'attente (20 min)

Choisissez vos structures de données. Il faut pouvoir, rapidement :

- savoir si un joueur est en file, dans quelle file, depuis quand ;
- parcourir une file **dans l'ordre d'arrivée** ;
- retrouver le match d'un joueur, et les participants d'un match ;
- savoir jusqu'à quand un joueur est pénalisé.

Implémentez `joinQueue`, `leaveQueue`, `getPlayerState`, `getQueueStats` et les événements
`queue:joined` / `queue:left`. Les erreurs sont des `EngineError` avec un `code`
(`ALREADY_IN_QUEUE`, `IN_MATCH`, `PENALIZED`, `NOT_IN_QUEUE`).

::: tip Le temps
Utilisez **uniquement** `Date.now()`, `setTimeout` et `setInterval` : les tests les remplacent par une
horloge simulée (`mock.timers`). Pas de `performance.now()` ni de `new Date()` pour mesurer l'attente.
:::

## Étape 2 — Le tick (25 min)

`tick()` forme les matchs de chaque file selon [§4 des règles](./regles-metier#_4-le-tick-former-les-matchs) :
pivot = plus ancien non apparié, tolérance **du pivot**, plus proche en Elo, égalité → plus ancien,
3 partenaires en 2v2 puis équipes `{a, d}` contre `{b, c}`.

Conseil : écrivez l'algorithme comme une **fonction pure** (entrée : la liste ordonnée des joueurs en
file et l'heure ; sortie : les groupes formés), testable seule. Vous la réutiliserez telle quelle
dans un worker au TP5.

`tick()` renvoie une `Promise` (le calcul deviendra asynchrone au TP5) ; `start()` l'appelle toutes
les `tickMs` avec `setInterval`, `stop()` arrête **tout** (intervalle et timers en cours).

## Étape 3 — Ready check (20 min)

À la formation d'un match : `queue:left` (raison `matched`) pour chaque joueur, puis `match:found`
`{ matchId, mode, teamA, teamB, expiresAt }`, et un `setTimeout(readyCheckMs)`.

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
  interroge.

## Étape 4 — Résultats et déconnexions (15 min)

`report(matchId, playerId, result)` : quand tous ont déclaré, `match:finished` ou `match:disputed`
([§6](./regles-metier#_6-resultat)). Démarrez aussi, à `match:started`, un timer `reportTimeoutMs` :
s'il expire avant toutes les déclarations, le match est **contesté**.

`disconnect(playerId)` : voir [§7](./regles-metier#_7-deconnexions).

## Étape 5 — Vos tests avec horloge simulée (10 min)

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
pnpm verify tp3
pnpm test
```

## Pièges classiques

- Retirer un élément d'un tableau **pendant** qu'on le parcourt (indices décalés, joueurs sautés).
- Utiliser la tolérance du **candidat** au lieu de celle du pivot.
- Émettre `match:found` **avant** d'avoir mis à jour l'état : un listener qui appelle
  `getPlayerState` (ou `accept`) pendant l'`emit` voit un état incohérent. `emit` est **synchrone**.
- Oublier `clearTimeout` : le match est « annulé » alors qu'il est déjà terminé.
- Remettre en file **tous** les participants après un refus, fautif compris.
- Un `Set` d'acceptations rend la double acceptation inoffensive ; un compteur, non.

## Bonus

- Statistiques par tranche d'Elo (`< 1200`, `1200–1600`, `> 1600`) dans `getQueueStats`… sans
  changer la forme imposée (ajoutez une autre méthode).
- **Groupes** : deux amis entrent ensemble en 2v2 et sont équilibrés face à deux joueurs solo.
- Optimiser l'appariement (tri par Elo + recherche dichotomique) en gardant exactement les mêmes
  résultats que l'algorithme de référence — prouvez-le par un test comparatif sur des files aléatoires.
