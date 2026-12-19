# Dashboard spectateur (React)

Le client web est fourni, sauf **une page** : le dashboard spectateur (`#/spectateur`), qui affiche en
direct l'état de la file et le classement. Vous l'écrivez en deux temps :

| Séance | Partie | Durée indicative |
|---|---|---|
| TP2 | Brancher les deux flux SSE et afficher les données | ~30 min |
| TP6 | Variations d'Elo, état dérivé, robustesse (StrictMode, fuites) | ~15 min |

Notions visées : `useEffect` **avec nettoyage**, dépendances d'un effet, `useRef`, état dérivé, `useMemo`,
clés de liste, re-rendus.

Au TP2, votre serveur n'a pas encore de flux SSE : travaillez avec le faux serveur (`pnpm mock`). Au TP4, la
page deviendra le meilleur moyen de tester **vos** routes SSE : si le dashboard reste vide avec votre
serveur alors qu'il fonctionne avec `pnpm mock`, c'est le serveur qu'il faut regarder.

---

## 1. Ce qu'on veut obtenir

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Arena    Jouer  [Spectateur]                         API : http://localhost:3000│
├─────────────────────────────────────┬────────────────────────────────────────┤
│ File d'attente        ● connecté    │ Classement en direct      ● connecté   │
│ ┌─────────┐ ┌─────────┐ ┌─────────┐ │ Mis à jour à 14:32:07                  │
│ │ 1V1     │ │ 2V2     │ │ TOTAL   │ │ Rang  Joueur      Elo  Variation V/D/N │
│ │ 12      │ │ 5       │ │ 17      │ │  1    alice_42   1324     +14    5/1/0 │
│ │ en att. │ │ en att. │ │ joueurs │ │  2    bob        1262            3/2/1 │
│ │ · 3.4 s │ │ · 8.1 s │ │ en file │ │  3    carol      1240      −16   2/2/0 │
│ └─────────┘ └─────────┘ └─────────┘ │  …                                     │
└─────────────────────────────────────┴────────────────────────────────────────┘
        QueueStatsPanel                          LeaderboardTable
        (useQueueStats)                          (useLiveLeaderboard)
```

Pour voir la page bouger : `pnpm mock`, `pnpm client`, `pnpm bots -- --count 30`, puis
http://localhost:8080/#/spectateur.

---

## 2. Organisation du client

```
client/
  src/
    api/            types du contrat, appels REST (client.ts), messages d'erreur
    hooks/          useArenaSocket (WebSocket + reconnexion), useSse, useNow, useHashRoute…
    components/     petits composants partagés : StatusBadge, EloDelta, Notices
    game/           écran « Jouer » (fourni) : GamePage, PlayerSetup, MatchFoundModal…
    spectator/      ← VOTRE TRAVAIL
      useLiveLeaderboard.ts   flux SSE /events/leaderboard
      useQueueStats.ts        flux SSE /events/queue
      LeaderboardTable.tsx    tableau du classement
      QueueStatsPanel.tsx     stats de file
      SpectatorPage.tsx       la page qui assemble le tout
    App.tsx         navigation par hash : #/ et #/spectateur
  verify/           tests d'auto-vérification (Vitest + Testing Library)
```

Les fichiers de `spectator/` existent déjà sous forme de **stubs** : signatures typées, TODO détaillés en
commentaire, et un rendu « À implémenter » qui ne casse pas le reste de l'application. Ne changez pas les
signatures exportées (noms, paramètres, types de retour, `data-testid`) : les tests s'en servent.

Lisez l'écran « Jouer » pour vous inspirer : `game/LiveSidebar.tsx` et `hooks/useSse.ts` font quelque chose
de proche. **N'importez pas `useSse`** dans vos hooks : le but est d'écrire l'effet vous-même.

---

## 3. TP2 — brancher les flux

### Étape 1 : `useLiveLeaderboard(apiUrl)`

Renvoie `{ entries, status, lastUpdate }`.

1. Trois `useState` : `entries` (`[]`), `status` (`'connecting'`), `lastUpdate` (`null`).
2. Un `useEffect` qui dépend de `[apiUrl]` :
   - `` const source = new EventSource(`${apiUrl}/events/leaderboard`) `` ;
   - `source.addEventListener('leaderboard', (ev) => …)` : `JSON.parse(ev.data)` donne un
     `LeaderboardEntry[]` ; mettez-le dans `entries` (avec `delta: 0` pour l'instant) et
     `setLastUpdate(new Date())` ;
   - `source.onopen` → `'open'`, `source.onerror` → `'error'` ;
   - **renvoyez la fonction de nettoyage** : `return () => source.close();`
3. Ne recréez pas l'`EventSource` après une erreur : il se reconnecte tout seul.

### Étape 2 : `useQueueStats(apiUrl)`

Même structure, sur `/events/queue` et l'événement `queue`. Renvoie `{ stats, status }`, avec
`stats = null` tant que rien n'est arrivé.

### Étape 3 : `LeaderboardTable`

- Liste vide → `<p className="muted">Aucun joueur pour le moment.</p>`.
- Sinon un `<table className="leaderboard">` : en-tête puis une ligne par joueur, **triée par rang**.
- Triez une **copie** : `[...entries].sort((a, b) => a.rank - b.rank)`. `entries.sort(…)` modifierait la prop
  (un tableau qui appartient au parent) : interdit en React.
- `key={e.id}`, pas l'index : quand un joueur passe de la 5e à la 3e place, React doit déplacer **sa** ligne.
- Entourez le tri d'un `useMemo(…, [entries])` : il n'est refait que si la liste change.

### Étape 4 : `QueueStatsPanel`

- `stats === null` → `<p className="muted">En attente des statistiques…</p>`.
- Sinon un bloc par mode avec `data-testid="queue-1v1"` / `"queue-2v2"` : le mode, le nombre de joueurs en
  attente, l'attente moyenne en secondes **avec une décimale** (`(avgWaitMs / 1000).toFixed(1) + ' s'`).

### Étape 5 : `SpectatorPage`

Appelez les deux hooks avec `API_URL` (`src/config.ts`) et assemblez la page (structure conseillée dans le
commentaire du fichier, classes CSS déjà prêtes).

Vérifiez : `pnpm --dir client verify tp2`.

---

## 4. TP6 — variations d'Elo et robustesse

### Étape 6 : calculer les variations (`delta`)

Chaque `LiveEntry` a un champ `delta` = Elo actuel − Elo du **même joueur** dans l'événement `leaderboard`
**précédent** (0 si le joueur n'y figurait pas).

- Mémorisez les Elo du dernier événement dans un `useRef(new Map<string, number>())`.
  Pourquoi une ref et pas un état ? Cette Map n'est **pas affichée** : la modifier ne doit pas provoquer de
  rendu, et on la lit dans un callback d'événement.
- À chaque événement : calculez les `delta` à partir de la Map, **puis** remplacez la Map.

### Étape 7 : mettre en évidence les variations

Dans `LeaderboardTable` :

- colonne « Variation » : `<EloDelta delta={e.delta} />` (fourni, affiche `+12` en vert / `−8` en rouge),
  **seulement si `delta !== 0`** ;
- classe de ligne `changed-up` / `changed-down` (une animation de surbrillance est déjà prévue dans
  `styles.css`).

### Étape 8 : le total (état dérivé)

Dans `QueueStatsPanel`, un bloc `data-testid="queue-total"` affiche le total des joueurs en file.
Calculez-le **à partir de `stats`** (`useMemo`) : ne créez pas un `useState` de plus qu'il faudrait garder
synchronisé avec `stats` (« état dérivé dupliqué », source classique de bugs).

### Étape 9 : vérifier qu'il n'y a pas de fuite

Ouvrez les outils de développement (onglet Réseau, filtre `EventStream`), allez sur `#/spectateur`, revenez
sur `#/`, recommencez plusieurs fois : il ne doit jamais y avoir plus de deux flux ouverts. Côté serveur, le
nombre de listeners de vos `EventEmitter` (`emitter.listenerCount('…')`) ne doit pas grimper non plus.

Vérifiez : `pnpm --dir client verify` (tout doit être vert).

---

## 5. Pièges classiques

| Symptôme | Cause | Correction |
|---|---|---|
| Rien ne s'affiche, mais l'onglet Réseau montre des événements | `source.onmessage = …` : il ne reçoit que les événements **sans nom** | `source.addEventListener('leaderboard', …)` |
| **Deux** connexions SSE au chargement, en développement | `<StrictMode>` (dans `main.tsx`) monte, démonte puis remonte chaque composant pour révéler les effets mal nettoyés | Ce n'est pas un bug si le nettoyage ferme la première : vous verrez une connexion ouverte puis fermée aussitôt. Sans nettoyage, deux flux restent ouverts. Ne retirez pas StrictMode pour « corriger » |
| Le nombre de connexions augmente à chaque visite de la page | Fuite d'`EventSource` : pas de `return () => source.close()` | Toujours nettoyer ce qu'un effet ouvre (flux, timers, listeners) |
| Changer `?api=` ne change rien | `apiUrl` absent des dépendances de l'effet | `useEffect(…, [apiUrl])` |
| Le classement « saute » ou toutes les lignes clignotent | `key={index}` | `key={e.id}` |
| Ordre bizarre dans le parent après le tri | `entries.sort()` trie la prop en place | Trier une copie |
| « Rendered more hooks than during the previous render » | Un `useMemo` placé **après** un `return` conditionnel | Tous les hooks en haut du composant, avant tout `return` |
| `delta` toujours à 0 | La Map est remplacée **avant** le calcul, ou recréée à chaque rendu (`new Map()` hors `useRef`) | Calculer, puis remplacer ; garder la Map dans une ref |
| Erreur CORS dans la console | Le serveur n'autorise pas `http://localhost:8080` | `@fastify/cors` (déjà dans le starter) ; vérifier que vos routes SSE envoient bien ses en-têtes : avec `reply.raw.writeHead`, les en-têtes posés par Fastify ne sont **pas** envoyés, il faut les recopier |

---

## 6. Vérification

```bash
pnpm --dir client verify        # tous les tests du dashboard
pnpm --dir client verify tp2    # seulement la partie TP2
pnpm --dir client verify tp6    # seulement la partie TP6
pnpm --dir client typecheck     # erreurs de types
```

Les tests utilisent un **faux `EventSource`** : ils n'ont pas besoin de serveur. Ils vérifient en boîte
noire que vos hooks se connectent à la bonne URL, suivent les événements, exposent l'état de connexion et
**ferment le flux au démontage** (y compris en StrictMode), et que les composants affichent rang, nom, Elo,
variations et stats par mode. En cas d'échec, lisez le message : il indique ce qui était **attendu** et
donne un **indice**.
