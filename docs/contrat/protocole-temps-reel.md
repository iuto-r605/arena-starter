# Protocole temps réel d'Arena (WebSocket et SSE)

Ce document complète [`openapi.yaml`](./openapi.yaml), qui décrit le REST. Il fixe **exactement** ce que
votre serveur doit accepter et envoyer : le client web, les bots et les suites `pnpm verify tp4` / `tp6`
s'appuient dessus.

| Canal | URL | Sens | Jalon |
|---|---|---|---|
| WebSocket joueur | `GET /ws?playerId=…` (TP4), puis `GET /ws?token=…` (TP6) | bidirectionnel | TP4, TP6 |
| SSE classement | `GET /events/leaderboard` | serveur → client | TP4 |
| SSE file d'attente | `GET /events/queue` | serveur → client | TP4 |

Conventions communes :

- Chaque message WebSocket est **un objet JSON** (trame texte) avec un champ `type`.
- Les dates sont des chaînes ISO 8601 UTC (`"2026-03-14T09:26:53.589Z"`).
- Les id de joueurs et de matchs sont des chaînes (UUID).
- `PlayerSummary = { id, name, elo }`.

---

## 1. WebSocket `/ws`

### 1.1 Connexion

| Mode du serveur | URL de connexion | Si l'identification échoue |
|---|---|---|
| Sans authentification (TP4–TP5) | `ws://localhost:3000/ws?playerId=<id>` | fermeture **4404** (joueur inconnu ou `playerId` absent) |
| Avec authentification (TP6) | `ws://localhost:3000/ws?token=<jwt>` | fermeture **4401** (token absent, invalide, expiré, ou `?playerId=` utilisé) |

Le navigateur ne permet pas d'ajouter un en-tête `Authorization` à un WebSocket : le token passe donc dans
l'URL. Le serveur vérifie l'identité **au handshake**, puis :

1. si le joueur a déjà une connexion ouverte, l'**ancienne** est fermée avec le code **4000** (la nouvelle la
   remplace : une seule connexion par joueur) ;
2. il envoie immédiatement `welcome`.

> Les codes 4xxx sont envoyés **après** l'ouverture du WebSocket, dans la trame de fermeture : le client voit
> d'abord `open`, puis `close` avec `event.code === 4404`, par exemple.

### 1.2 Codes de fermeture

| Code | Qui ferme | Signification | Le client doit-il se reconnecter ? |
|---|---|---|---|
| `1000` | client ou serveur | Fermeture normale | non |
| `1001` | serveur | Arrêt du serveur (`app.close()`, SIGINT/SIGTERM) | oui, plus tard |
| `4000` | serveur | Connexion remplacée par une nouvelle connexion du même joueur | **non** (sinon les deux onglets se volent la connexion en boucle) |
| `4401` | serveur | Authentification refusée | **non** : il faut d'abord obtenir un nouveau token (`/auth/login`) |
| `4404` | serveur | Joueur inconnu | **non** |

### 1.3 Déconnexion

Quand la connexion d'un joueur se ferme (quelle qu'en soit la raison, sauf remplacement 4000), le serveur
appelle `engine.disconnect(playerId)` :

- joueur **en file** → retiré de la file (événement moteur `queue:left` avec `reason: 'disconnected'` ;
  aucun message ne peut lui être envoyé) ;
- joueur **en ready check** → compte comme un **refus** : le match est annulé (`match:cancelled`,
  `reason: 'declined'`) et ce joueur est pénalisé ;
- joueur **en match démarré** → rien de particulier : le match attend toujours sa déclaration.

En cas de remplacement (4000), le joueur reste connecté via la nouvelle connexion : on **n'appelle pas**
`disconnect`.

### 1.4 Messages client → serveur

| `type` | Champs | Effet | Erreurs possibles |
|---|---|---|---|
| `queue:join` | `mode: '1v1' \| '2v2'` | Entre en file | `VALIDATION`, `ALREADY_IN_QUEUE`, `IN_MATCH`, `PENALIZED`, `RATE_LIMITED` |
| `queue:leave` | — | Quitte la file | `NOT_IN_QUEUE`, `RATE_LIMITED` |
| `match:accept` | `matchId` | Accepte le match proposé | `VALIDATION`, `MATCH_NOT_FOUND`, `NOT_PARTICIPANT` |
| `match:decline` | `matchId` | Refuse : annulation immédiate, pénalité | `VALIDATION`, `MATCH_NOT_FOUND`, `NOT_PARTICIPANT` |
| `match:report` | `matchId`, `result: 'win' \| 'loss' \| 'draw'` | Déclare le résultat **de son point de vue** | `VALIDATION`, `MATCH_NOT_FOUND`, `NOT_PARTICIPANT`, `MATCH_NOT_STARTED`, `ALREADY_REPORTED` |

```json
{ "type": "queue:join", "mode": "2v2" }
{ "type": "queue:leave" }
{ "type": "match:accept", "matchId": "6c1d0b9e-2f4a-4d8e-9b17-3a5c7e9f1d20" }
{ "type": "match:decline", "matchId": "6c1d0b9e-2f4a-4d8e-9b17-3a5c7e9f1d20" }
{ "type": "match:report", "matchId": "6c1d0b9e-2f4a-4d8e-9b17-3a5c7e9f1d20", "result": "win" }
```

Règles :

- Un message qui n'est pas du JSON, sans `type`, avec un `type` inconnu ou des champs invalides →
  `error` avec le code `VALIDATION`, **à l'émetteur seulement**. La connexion reste ouverte.
- **TP6** : au plus **10 messages `queue:join` / `queue:leave` par période de 30 s** et par joueur ; au-delà,
  `error` avec le code `RATE_LIMITED` (le message est ignoré).
- Accepter un match déjà accepté, ou accepter / refuser un match déjà démarré, est sans effet (pas d'erreur).

### 1.5 Messages serveur → client

#### `welcome` — juste après la connexion

```json
{
  "type": "welcome",
  "player": { "id": "3f0c1e9a-6a2b-4c7d-9e51-2b8f0d6a4c11", "name": "alice_42", "elo": 1200,
              "wins": 0, "losses": 0, "draws": 0, "disputes": 0 }
}
```

`player` est un `Player` complet (cf. OpenAPI). C'est **le seul moyen** pour un client connecté par token
de connaître son id.

#### `queue:joined` — réponse à `queue:join`

```json
{ "type": "queue:joined", "mode": "1v1" }
```

#### `queue:left` — sortie de file

```json
{ "type": "queue:left", "reason": "left" }
```

| `reason` | Quand |
|---|---|
| `left` | En réponse à `queue:leave` |
| `matched` | Le joueur vient d'être apparié : envoyé **juste avant** `match:found` |

(`disconnected` existe côté moteur, mais ne peut pas être envoyé au joueur déconnecté.)

#### `match:found` — un match est proposé (début du ready check)

```json
{
  "type": "match:found",
  "matchId": "6c1d0b9e-2f4a-4d8e-9b17-3a5c7e9f1d20",
  "mode": "2v2",
  "teamA": [ { "id": "p1", "name": "alice_42", "elo": 1310 }, { "id": "p4", "name": "dan", "elo": 1190 } ],
  "teamB": [ { "id": "p2", "name": "bob", "elo": 1260 }, { "id": "p3", "name": "carol", "elo": 1240 } ],
  "yourTeam": "A",
  "expiresAt": "2026-03-14T09:27:03.589Z"
}
```

Envoyé à **chaque participant** (seul `yourTeam` diffère). `expiresAt` = date de création + `readyCheckMs`
(10 s par défaut). Les Elo sont ceux du moment de l'appariement.

#### `match:started` — tout le monde a accepté

```json
{ "type": "match:started", "matchId": "6c1d0b9e-2f4a-4d8e-9b17-3a5c7e9f1d20" }
```

Les participants peuvent maintenant envoyer `match:report`.

#### `match:cancelled` — le ready check a échoué

Joueur **non fautif** (il avait accepté) :

```json
{ "type": "match:cancelled", "matchId": "6c1d0b9e-…", "reason": "declined", "requeued": true }
```

Joueur **fautif** (il a refusé, s'est déconnecté, ou n'a pas répondu à temps) :

```json
{ "type": "match:cancelled", "matchId": "6c1d0b9e-…", "reason": "timeout", "requeued": false,
  "penaltyUntil": "2026-03-14T09:27:33.589Z" }
```

| Champ | Valeurs |
|---|---|
| `reason` | `declined` : au moins un refus (ou une déconnexion) ; `timeout` : `expiresAt` dépassé sans refus |
| `requeued` | `true` : le joueur est **remis en file avec son ancienne date d'entrée** (donc en tête). Aucun `queue:joined` n'est renvoyé. `false` : il n'est plus en file. |
| `penaltyUntil` | Présent seulement pour un joueur fautif : fin de la pénalité (`declinePenaltyMs`, 30 s). D'ici là, `queue:join` → `PENALIZED`. |

#### `match:finished` — les déclarations concordent

```json
{ "type": "match:finished", "matchId": "6c1d0b9e-…", "result": "win", "eloBefore": 1310, "eloAfter": 1324 }
```

`result` est **du point de vue du destinataire** ; `eloBefore` / `eloAfter` sont **ses** Elo. Le match est
enregistré (transaction TP2) **avant** l'envoi de ce message : un `GET /players/:id` juste après renvoie le
nouvel Elo. Le joueur est de nouveau libre (`idle`) : il doit renvoyer `queue:join` pour rejouer.

#### `match:disputed` — les déclarations ne concordent pas

```json
{ "type": "match:disputed", "matchId": "6c1d0b9e-…" }
```

Le match est enregistré avec `status: "disputed"`, `scoreA: null`, **sans changement d'Elo** ; le compteur
`disputes` de chaque participant est incrémenté. Les joueurs repassent `idle`.

Cohérence des déclarations : chaque déclaration est convertie en score de l'équipe A
(équipe A : `win` → 1, `loss` → 0, `draw` → 0,5 ; équipe B : `win` → 0, `loss` → 1, `draw` → 0,5).
Le match est terminé si **toutes** donnent le même score, contesté sinon.

#### `error`

```json
{ "type": "error", "code": "PENALIZED", "message": "Pénalité de refus en cours" }
```

| `code` | Cause |
|---|---|
| `VALIDATION` | Message illisible ou champs invalides |
| `ALREADY_IN_QUEUE` | `queue:join` alors que le joueur est déjà en file |
| `IN_MATCH` | `queue:join` pendant un ready check ou un match |
| `PENALIZED` | `queue:join` pendant une pénalité de refus |
| `NOT_IN_QUEUE` | `queue:leave` alors que le joueur n'est pas en file |
| `MATCH_NOT_FOUND` | `matchId` inconnu ou match déjà terminé / annulé |
| `NOT_PARTICIPANT` | Le joueur ne fait pas partie de ce match |
| `MATCH_NOT_STARTED` | `match:report` avant `match:started` |
| `ALREADY_REPORTED` | Deuxième `match:report` du même joueur |
| `RATE_LIMITED` | TP6 : plus de 10 `queue:join` / `queue:leave` en 30 s |

`message` est libre (en français), destiné à l'affichage.

---

## 2. Diagrammes de séquence

### 2.1 Parcours nominal (1v1) : file → match trouvé → accepté → démarré → déclaré → terminé

```mermaid
sequenceDiagram
    autonumber
    participant A as Client Alice
    participant S as Serveur
    participant B as Client Bob
    A->>S: connexion /ws?playerId=alice
    S-->>A: welcome { player }
    B->>S: connexion /ws?playerId=bob
    S-->>B: welcome { player }
    A->>S: queue:join { mode: "1v1" }
    S-->>A: queue:joined { mode: "1v1" }
    B->>S: queue:join { mode: "1v1" }
    S-->>B: queue:joined { mode: "1v1" }
    Note over S: tick (≤ 1 s) : |Elo A − Elo B| ≤ tolérance
    S-->>A: queue:left { reason: "matched" }
    S-->>A: match:found { matchId, teamA, teamB, yourTeam: "A", expiresAt }
    S-->>B: queue:left { reason: "matched" }
    S-->>B: match:found { matchId, teamA, teamB, yourTeam: "B", expiresAt }
    A->>S: match:accept { matchId }
    B->>S: match:accept { matchId }
    S-->>A: match:started { matchId }
    S-->>B: match:started { matchId }
    Note over A,B: la partie se joue (simulée)
    A->>S: match:report { matchId, result: "win" }
    B->>S: match:report { matchId, result: "loss" }
    Note over S: cohérent → enregistrement en transaction, Elo mis à jour
    S-->>A: match:finished { result: "win", eloBefore: 1200, eloAfter: 1216 }
    S-->>B: match:finished { result: "loss", eloBefore: 1200, eloAfter: 1184 }
    Note over S: SSE /events/leaderboard : nouvel événement leaderboard
```

### 2.2 Refus

```mermaid
sequenceDiagram
    autonumber
    participant A as Client Alice
    participant S as Serveur
    participant B as Client Bob
    S-->>A: match:found { matchId, expiresAt }
    S-->>B: match:found { matchId, expiresAt }
    A->>S: match:accept { matchId }
    B->>S: match:decline { matchId }
    Note over S: annulation immédiate (sans attendre expiresAt)
    S-->>A: match:cancelled { reason: "declined", requeued: true }
    S-->>B: match:cancelled { reason: "declined", requeued: false, penaltyUntil }
    Note over S: Alice revient en file avec son ancienne date d'entrée
    B->>S: queue:join { mode: "1v1" }
    S-->>B: error { code: "PENALIZED" }
```

Une **déconnexion** pendant le ready check produit exactement la même séquence (le joueur déconnecté est
le fautif ; il ne reçoit évidemment rien).

### 2.3 Expiration du ready check

```mermaid
sequenceDiagram
    autonumber
    participant A as Client Alice
    participant S as Serveur
    participant B as Client Bob
    S-->>A: match:found { matchId, expiresAt = t + 10 s }
    S-->>B: match:found { matchId, expiresAt = t + 10 s }
    A->>S: match:accept { matchId }
    Note over B: Bob ne répond pas
    Note over S: t + 10 s : timer du ready check
    S-->>A: match:cancelled { reason: "timeout", requeued: true }
    S-->>B: match:cancelled { reason: "timeout", requeued: false, penaltyUntil }
    B->>S: match:accept { matchId }
    S-->>B: error { code: "MATCH_NOT_FOUND" }
```

### 2.4 Contestation

```mermaid
sequenceDiagram
    autonumber
    participant A as Client Alice
    participant S as Serveur
    participant B as Client Bob
    S-->>A: match:started { matchId }
    S-->>B: match:started { matchId }
    A->>S: match:report { matchId, result: "win" }
    B->>S: match:report { matchId, result: "win" }
    Note over S: A dit scoreA = 1, B dit scoreA = 0 → incohérent
    Note over S: match enregistré "disputed", Elo inchangés, disputes + 1
    S-->>A: match:disputed { matchId }
    S-->>B: match:disputed { matchId }
    A->>S: match:report { matchId, result: "draw" }
    S-->>A: error { code: "MATCH_NOT_FOUND" }
```

---

## 3. SSE (Server-Sent Events)

### 3.1 Format

Requête `GET` ordinaire ; la réponse reste ouverte :

```
HTTP/1.1 200 OK
content-type: text/event-stream
cache-control: no-cache
connection: keep-alive
```

Chaque événement est **nommé** (`event:`) et sa donnée est du JSON sur une seule ligne (`data:`). Il se termine par
une ligne vide :

```
event: leaderboard
data: [{"rank":1,"id":"p1","name":"alice_42","elo":1324,"wins":5,"losses":1,"draws":0}]

```

- Le serveur envoie un commentaire `: ping` toutes les ~15 s (heartbeat) pour garder la connexion ouverte.
- À la déconnexion du client, le serveur **retire ses listeners et arrête ses timers** (sinon fuite mémoire).
- À l'arrêt du serveur, les flux sont fermés proprement.
- Côté navigateur : `new EventSource(url)` puis `source.addEventListener('leaderboard', …)` (un événement
  nommé **n'arrive pas** dans `onmessage`). `EventSource` se reconnecte tout seul après une coupure.

### 3.2 `GET /events/leaderboard`

| Événement | Donnée | Quand |
|---|---|---|
| `leaderboard` | `LeaderboardEntry[]` : le **top 20** (même forme que les `items` de `GET /leaderboard`) | à la connexion, puis après chaque match **terminé** (WebSocket ou `POST /matches`) et après un import |

### 3.3 `GET /events/queue`

| Événement | Donnée | Quand |
|---|---|---|
| `queue` | `getQueueStats()` du moteur | à la connexion, puis **toutes les secondes** |

```
event: queue
data: {"1v1":{"waiting":12,"avgWaitMs":3400},"2v2":{"waiting":5,"avgWaitMs":8100}}

```

`waiting` = nombre de joueurs en file pour ce mode ; `avgWaitMs` = attente moyenne (en ms, depuis leur date
d'entrée) des joueurs **actuellement** en file, 0 si la file est vide.

---

## 4. Essayer à la main

Dans la console du navigateur (ou un script Node 24, `WebSocket` et `fetch` sont globaux) :

```js
const api = 'http://localhost:3000';
const p = await (await fetch(api + '/players', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'test_ws' }),
})).json();
const ws = new WebSocket(`ws://localhost:3000/ws?playerId=${p.id}`);
ws.onmessage = (e) => console.log('←', JSON.parse(e.data));
ws.onclose = (e) => console.log('fermé', e.code, e.reason);
ws.onopen = () => ws.send(JSON.stringify({ type: 'queue:join', mode: '1v1' }));

const sse = new EventSource(api + '/events/queue');
sse.addEventListener('queue', (e) => console.log('queue', JSON.parse(e.data)));
```

Le faux serveur `pnpm mock` implémente ce protocole (de façon simpliste) : comparez vos réponses aux siennes.
