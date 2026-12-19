# Sujet : Arena

## Le projet

**Arena** est le back-end de matchmaking d'un jeu compétitif fictif. Le jeu lui-même n'existe pas :
seul le serveur qui **organise les parties** nous intéresse.

Parcours d'un joueur :

1. Le joueur se connecte et **entre en file d'attente** pour un mode (1v1 ou 2v2).
2. Toutes les secondes, le **moteur de matchmaking** tente de former des matchs équilibrés. Au départ,
   il n'apparie que des joueurs d'Elo proche (±50). **Plus un joueur attend, plus la tolérance
   s'élargit**, pour qu'un joueur très fort ou très faible ne patiente pas indéfiniment.
3. Quand un match est trouvé, chaque joueur reçoit **« Match trouvé ! »** et dispose de **10 s pour
   accepter** (ready check). Si quelqu'un refuse ou ne répond pas, il est pénalisé et les autres
   retournent **en tête de file**.
4. Le match se joue (simulé). Les participants **déclarent le résultat**. Si les déclarations
   concordent, l'**Elo** de chacun est mis à jour ; sinon, le match est **contesté**.
5. Le **classement** et les **statistiques de la file** se mettent à jour en direct.

```
            WebSocket (jouer)                 SSE (regarder)
 ┌────────┐ ◄──────────────► ┌──────────────────────────────┐ ──────► ┌────────────┐
 │ Client │                  │            Arena             │         │ Dashboard  │
 │ joueur │  REST (profils,  │ routes → services → repos    │         │ spectateur │
 └────────┘  classement)     │        ▲            │        │         └────────────┘
 ┌────────┐ ◄──────────────► │   moteur de     SQLite       │
 │  Bots  │                  │   matchmaking  (node:sqlite) │ ◄── import CSV (stream)
 └────────┘                  └──────────────────────────────┘
```

Vous ne codez que le **serveur** (dossier `src/`) et, côté client, un **dashboard spectateur** en React.
Tout le reste est fourni : client joueur, contrat d'API, bots, générateur d'historique, faux serveur,
suites de vérification. Les règles du jeu sont précisées dans [Règles métier](./regles-metier) et le
format des échanges dans le [contrat](./contrat/protocole-temps-reel).

## Stack imposée

- **Node 24**, TypeScript exécuté nativement (`node src/server.ts`, sans build) ;
- **Fastify 5** (+ `@fastify/websocket`, `@fastify/cors`, `@fastify/rate-limit`), schémas **TypeBox** ;
- **`node:sqlite`** (pas d'ORM), migrations SQL versionnées ;
- **`node:test`** pour les tests ; **pnpm** ; ESLint + `tsc --noEmit`.

Rappels liés au *type stripping* : imports avec l'extension `.ts`, `import type` pour les types,
pas d'`enum`, pas de `namespace`, pas de *parameter properties*.

## Déroulé

Un seul dépôt du TP1 au TP6 : chaque séance part de l'état laissé par la précédente. Chaque
semaine compte un TD et un TP : la brique vue au **TD n** est intégrée au **TP n** de la même semaine.

| Séance | Thème | Brique de TD réutilisée | Jalon vérifiable |
|---|---|---|---|
| [TP1](./tp1) | Elo 1v1/2v2, moteur : file d'attente et tick | TD1 | Le moteur forme des matchs ; `pnpm verify tp1` |
| [TP2](./tp2) | API REST (repository en mémoire) ; **dashboard React (1)** | TD2 | Le client affiche le classement ; `pnpm verify tp2` |
| [TP3](./tp3) | SQLite, migrations, transaction, données de démo, tests | TD3 | Données conservées au redémarrage ; `pnpm verify tp3` |
| [TP4](./tp4) | Moteur : ready check et résultats ; WebSocket, SSE, déconnexions | TD4 | Plusieurs navigateurs + 200 bots ; `pnpm verify tp4` |
| [TP5](./tp5) | Import CSV en stream, export, worker d'appariement | TD5 | 500 000 matchs sans faire dériver le tick ; `pnpm verify tp5` |
| [TP6](./tp6) | Auth HTTP + WS, anti-triche, Docker ; **dashboard React (2)** ; démo | TD6 | Démo de 5 min ; `pnpm verify tp6` |

Le [dashboard spectateur](./dashboard-react) (React, environ 45 min au total) est réparti entre le
TP2 (brancher les flux SSE) et le TP6 (variations d'Elo, robustesse). Il se vérifie avec
`pnpm verify:dashboard`.

## Organisation

- Travail en **binôme**, un dépôt git par binôme (créé à partir de ce dépôt de départ).
- Commitez **souvent**, avec des messages explicites ; chacun doit pouvoir expliquer tout le code.
- À chaque séance : lisez l'énoncé, lancez `pnpm verify tpN`, avancez point par point. L'enseignant
  vous aide à partir de la checklist.
- Les parties « Bonus » et ce qui n'est pas terminé en séance se font en travail personnel.
- La CI (GitHub Actions ou GitLab CI) lance `pnpm verify` à chaque push : le badge vert est une preuve
  d'avancement.

### Auto-vérification

```bash
pnpm verify tp3          # TP1 → TP3 (cumulatif)
pnpm verify --only tp3   # seulement le TP3
pnpm verify:dashboard    # dashboard React
```

```
TP4 — Moteur : ready check, résultats et déconnexions
  ✅ Quand tous acceptent : match:started et état in_match
  ❌ Un refus annule immédiatement : le fautif est pénalisé, l’autre retourne en file
     → Attendu : match:cancelled — attendu {...}, obtenu [...]
       Indice : …
  1/2 — il reste 1 point à corriger
```

Les tests de `verify` sont des tests **boîte noire** : ils n'utilisent que ce que l'énoncé impose
(exports, routes, messages). Ne les modifiez pas.

## Évaluation

| Composante | Poids | Modalités |
|---|---|---|
| Questionnaires Q1–Q3 | 10 % | Individuels, en début de TD4, TD5, TD6 |
| Code | 45 % | Grille de fonctionnalités par jalon, **tests d'évaluation de l'enseignant** (plus complets que `verify` : cas limites, concurrence, charge avec les bots), dashboard React (`pnpm verify:dashboard` + revue) |
| Qualité | 20 % | Architecture en couches, **vos tests** (`test/`), lint et typecheck sans erreur, lisibilité, commits |
| Démo et questions | 25 % | TP6 : démo de 5 min (la classe joue contre les bots, dashboard spectateur affiché), puis une question individuelle (event loop, concurrence, streams, workers…) |

::: warning Attention
Faire passer `verify` est **nécessaire mais pas suffisant**. Le code doit respecter les règles
métier dans tous les cas, pas seulement ceux des suites fournies.
:::
