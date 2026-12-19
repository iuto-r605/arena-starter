# Règles métier

Cette page fait **référence** : en cas de doute, c'est elle qui tranche (avec le
[contrat](./contrat/protocole-temps-reel)). Les suites `verify` et les tests d'évaluation vérifient
exactement ces règles.

## 1. Joueurs

| Champ | Règle |
|---|---|
| `id` | Chaîne unique (UUID, `crypto.randomUUID()`) |
| `name` | 2 à 20 caractères parmi `a-z A-Z 0-9 _ -`, **unique** |
| `elo` | Entier, **1200** à la création. Un seul Elo pour les deux modes |
| `wins`, `losses`, `draws` | Matchs terminés gagnés / perdus / nuls (0 à la création) |
| `disputes` | Matchs contestés auxquels le joueur a participé |

## 2. Elo

### 2.1 Score attendu et 1v1

Le **score attendu** de A face à B (sa probabilité de gagner) :

```
E(A) = 1 / (1 + 10 ^ ((Elo(B) − Elo(A)) / 400))
```

Après le match, avec `S(A)` ∈ {0 ; 0,5 ; 1} le score de A et `K = 32` :

```
Δ = Math.round(K × (S(A) − E(A)))
nouvel Elo(A) = Elo(A) + Δ
nouvel Elo(B) = Elo(B) − Δ
```

On arrondit **une seule fois** (`Math.round`) la variation : la somme des Elo est conservée.

| A | B | Résultat | E(A) | Δ | Après |
|---|---|---|---|---|---|
| 1200 | 1200 | A gagne | 0,5 | +16 | 1216 / 1184 |
| 1200 | 1200 | nul | 0,5 | 0 | 1200 / 1200 |
| 1200 | 1600 | A gagne (exploit) | 0,091 | +29 | 1229 / 1571 |
| 1600 | 1200 | A gagne (attendu) | 0,909 | +3 | 1603 / 1197 |

### 2.2 Équipes (2v2)

L'Elo d'une équipe est la **moyenne** de ses joueurs. On calcule la variation Δ comme en 1v1
entre les deux moyennes, puis **chaque joueur** de l'équipe A reçoit +Δ et chaque joueur de
l'équipe B reçoit −Δ.

Exemple : A = {1500, 1700} (moyenne 1600), B = {1300, 1500} (moyenne 1400), **B gagne** :
`E(A) = 0,76` et `Δ = Math.round(32 × (0 − 0,76)) = −24`.
Après : A = {1476, 1676}, B = {1324, 1524}.

## 3. File d'attente

- Deux files indépendantes : `1v1` et `2v2`. Un joueur est dans **au plus une** file.
- Une file est ordonnée par **date d'entrée** (du plus ancien au plus récent).
- Rejoindre la file est refusé si le joueur y est déjà (`ALREADY_IN_QUEUE`), s'il est en ready check
  ou en match (`IN_MATCH`), ou s'il est pénalisé (`PENALIZED`). Quitter une file où l'on n'est pas :
  `NOT_IN_QUEUE`.
- L'Elo pris en compte est celui du joueur **au moment où il entre en file**.

### 3.1 Tolérance

Un joueur qui attend depuis `w` millisecondes accepte un écart d'Elo de :

```
tolérance(w) = min(baseTolerance + toleranceStep × floor(w / toleranceStepEveryMs), maxTolerance)
```

Avec les valeurs par défaut (base 50, palier de 50 toutes les 5 s, maximum 400) :

| Attente | 0–4,9 s | 5–9,9 s | 10–14,9 s | 15 s | … | ≥ 35 s |
|---|---|---|---|---|---|---|
| Tolérance | ±50 | ±100 | ±150 | ±200 | … | ±400 (plafond) |

## 4. Le tick : former les matchs

Toutes les `tickMs` (1 s), pour **chaque file** :

1. Parcourir la file du **plus ancien au plus récent**. Le joueur courant `p` (s'il n'a pas déjà été
   apparié pendant ce tick) est le **pivot**.
2. Ses **candidats** : les autres joueurs non appariés tels que `|elo − elo(p)| ≤ tolérance(p)`.
   C'est la tolérance **du pivot** qui compte, pas celle du candidat.
3. **1v1** : s'il y a au moins un candidat, `p` est apparié au **plus proche en Elo** ; à distance
   égale, au **plus ancien**.
4. **2v2** : il faut **au moins 3 candidats** ; on prend les **3 plus proches** (à distance égale, les
   plus anciens). Équipes équilibrées : on trie les 4 joueurs par Elo décroissant `[a, b, c, d]`,
   puis **A = {a, d}** et **B = {b, c}**.
5. Les joueurs appariés quittent la file (`queue:left`, raison `matched`) et un ready check démarre.

Exemple (1v1, tout le monde vient d'arriver, tolérance ±50), file dans l'ordre d'arrivée :

```
pivot 1500 ─┬─ 1530 (écart 30)  ◄── choisi : plus proche, et plus ancien que 1470 à égalité
            ├─ 1470 (écart 30)
            └─ 1545 (écart 45)
puis pivot 1470 : seul candidat restant 1545 (écart 75 > 50) → pas de match ce tick
```

Exemple 2v2 : joueurs 1500, 1450, 1520, 1480 → triés `[1520, 1500, 1480, 1450]` →
A = {1520, 1450} (moyenne 1485), B = {1500, 1480} (moyenne 1490).

::: tip Concurrence (TP5)
Quand la file dépasse `workerThreshold` (500) joueurs, l'appariement est calculé dans un **worker**.
Pendant ce calcul asynchrone, des joueurs peuvent quitter la file : tout groupe contenant un joueur
qui n'est **plus en file** (ou qui en est sorti puis revenu) est **écarté** ; ses autres membres
restent en file pour le tick suivant. **Deux ticks ne se chevauchent jamais.**
:::

## 5. Ready check

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> queued: joinQueue
    queued --> idle: leaveQueue / disconnect
    queued --> ready_check: tick (match trouvé)
    ready_check --> in_match: tous acceptent
    ready_check --> queued: annulé, non fautif (remis en tête)
    ready_check --> penalized: annulé, fautif (refus, déconnexion, pas de réponse)
    penalized --> idle: après declinePenaltyMs
    in_match --> idle: résultat (terminé ou contesté)
```

- Le moteur émet `match:found` `{ matchId, mode, teamA, teamB, expiresAt }`
  (`expiresAt` = `Date.now() + readyCheckMs`, en millisecondes ; le WebSocket l'envoie en date ISO).
- **Tous acceptent** avant `expiresAt` → `match:started` `{ matchId }` : les joueurs sont `in_match`.
- **Un refus** (ou une **déconnexion**) → annulation **immédiate**, sans attendre la fin du délai.
- **Délai expiré** → annulation ; sont fautifs ceux qui n'ont pas accepté.
- À l'annulation : `match:cancelled` `{ matchId, declined, timedOut, requeued }`.
  - Les **fautifs** (`declined` ∪ `timedOut`) sont **pénalisés** pendant `declinePenaltyMs` (30 s) :
    ils ne peuvent pas rejoindre de file (`PENALIZED`). Un nouveau refus relance une pénalité complète.
  - Les **non fautifs** (`requeued`) retournent en file avec leur **ancienne date d'entrée** : ils se
    retrouvent donc **en tête**, et leur tolérance tient compte de toute leur attente.
- Accepter deux fois, ou accepter / refuser un match déjà démarré : **sans effet** (pas d'erreur).
- Accepter, refuser ou déclarer sur un match inconnu (ou terminé, ou annulé) : `MATCH_NOT_FOUND` ;
  sur le match d'un autre : `NOT_PARTICIPANT`.

Exemple chiffré (1v1, défauts) : Alice (1200) et Bob (1210) entrent à t = 0. Au tick de t = 1 s, match.
Carl (1240) et Dora (1230) arrivent à t = 1,5 s. À t = 2 s, Bob refuse : Bob est pénalisé jusqu'à
t = 32 s, Alice revient en file **avec sa date d'entrée t = 0**. Au tick suivant, Alice est la plus
ancienne : elle est servie en premier et prend Dora (écart 30 < écart 40 avec Carl).

## 6. Résultat

Chaque participant déclare `win`, `loss` ou `draw` **de son point de vue**. Chaque déclaration se
traduit en score de l'équipe A :

| Déclarant | `win` | `loss` | `draw` |
|---|---|---|---|
| équipe A | 1 | 0 | 0,5 |
| équipe B | 0 | 1 | 0,5 |

- Déclarer avant `match:started` : `MATCH_NOT_STARTED` ; deux fois : `ALREADY_REPORTED`.
- Quand **tous** ont déclaré :
  - si toutes les déclarations donnent **le même score** → `match:finished`
    `{ matchId, mode, teamA, teamB, scoreA }` ; le match est enregistré et les Elo mis à jour
    (règle du §2) **en une transaction** ;
  - sinon → `match:disputed` `{ matchId, mode, teamA, teamB }` ; le match est enregistré avec
    `status: 'disputed'`, `scoreA: null`, **sans changement d'Elo** (`eloChanges` avec
    `before = after`), et `disputes` est incrémenté pour chaque participant.
- **Délai de déclaration** : si toutes les déclarations ne sont pas arrivées `reportTimeoutMs`
  (120 s) après `match:started`, le match est **contesté** (`match:disputed`).
- Dans tous les cas, les joueurs redeviennent `idle` : ils doivent rejoindre la file pour rejouer.

Exemple : 1v1, Alice (A) déclare `win`, Bob (B) déclare `loss` → scores 1 et 1 → terminé, `scoreA = 1`.
Si Bob déclare aussi `win` → scores 1 et 0 → contesté.

## 7. Déconnexions

| État du joueur | Effet de `disconnect(playerId)` |
|---|---|
| `queued` | Retiré de la file (`queue:left`, raison `disconnected`) |
| `ready_check` | Compte comme un **refus** : annulation immédiate, joueur pénalisé |
| `in_match` | Rien : le match attend sa déclaration (ou le délai de déclaration) |
| autre | Rien |

## 8. Historique et classement

- `GET /players/:id/matches` : matchs du joueur (terminés et contestés), **du plus récent au plus
  ancien**.
- `GET /players/:id/elo-history` : `[{ at, elo }]` en ordre chronologique ; **premier point** =
  création du joueur (`elo: 1200`), puis **un point par match terminé** (aucun pour un match contesté).
- Classement : **Elo décroissant**, puis **nom croissant** ; `rank` commence à 1 et tient compte de la
  page (page 2 de taille 20 → rangs 21 à 40).

## 9. Options du moteur (valeurs par défaut)

| Option | Défaut | Rôle |
|---|---|---|
| `tickMs` | 1000 | Période du tick |
| `readyCheckMs` | 10 000 | Durée du ready check |
| `baseTolerance` | 50 | Tolérance initiale |
| `toleranceStep` | 50 | Élargissement par palier |
| `toleranceStepEveryMs` | 5000 | Durée d'un palier |
| `maxTolerance` | 400 | Plafond de tolérance |
| `declinePenaltyMs` | 30 000 | Durée de la pénalité |
| `workerThreshold` | 500 | Taille de file au-delà de laquelle on utilise le worker (TP5) |
| `reportTimeoutMs` | 120 000 | Délai de déclaration des résultats |

## 10. Anti-triche et limites (TP6)

- Seuls les participants peuvent accepter, refuser ou déclarer (`NOT_PARTICIPANT`).
- Au plus **10 `queue:join` / `queue:leave` par période glissante de 30 s** et par joueur ; au-delà,
  `error` `RATE_LIMITED` (l'action n'est pas exécutée).
- Au plus **5 tentatives de connexion par minute et par IP** sur `POST /auth/login` → `429 RATE_LIMITED`.
- Le résultat déclaré par un joueur n'est jamais cru seul : il faut que **tous** concordent.
