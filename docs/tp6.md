# TP6 — Sécurité, finalisation et démo

::: info En bref
**Durée** : 1h30 (dont ~15 min de dashboard React et la démo) · **Brique réutilisée** : TD6
(`hashPassword` / `verifyPassword`, `signJwt` / `verifyJwt`, hook d'authentification, `loadConfig`,
Dockerfile) · **Jalon** : démo de 5 min et rendu final ; `pnpm verify tp6` vert.
:::

## Objectifs

- Authentifier les joueurs (HTTP **et** WebSocket) : le JWT remplace le `?playerId=` provisoire du TP4.
- Règles **anti-triche** et limitation du spam.
- Configuration validée, arrêt propre, image Docker.
- Finir le dashboard spectateur et préparer la **démo**.

## Étape 1 — Mode authentifié (25 min)

`buildApp({ auth: { jwtSecret } })` active l'authentification. **Sans** l'option `auth`, l'application
reste en mode démo sans authentification (les vérifications des TP précédents en dépendent) : signalez-le
par un `app.log.warn`.

En mode authentifié :

| Route | Comportement |
|---|---|
| `POST /players` | **désactivée** → `404` |
| `POST /auth/register` `{ name, password }` | `201 { player, token }` ; mot de passe ≥ 8 caractères ; `409` si nom pris |
| `POST /auth/login` `{ name, password }` | `200 { token }` ; `401 UNAUTHORIZED` sinon ; **5 tentatives / min / IP** → `429 RATE_LIMITED` |
| `POST /matches`, `POST /admin/*` | en-tête `Authorization: Bearer <jeton>` obligatoire → sinon `401` |
| routes `GET` | publiques |

- Mots de passe : `scrypt` + sel aléatoire, comparaison avec `timingSafeEqual` (TD6). **Jamais** de
  mot de passe ni d'empreinte dans une réponse. Ajoutez la colonne par une **nouvelle migration**.
- Jeton : JWT HS256 (TD6), `sub` = id du joueur, expiration (par exemple 24 h).
- Rate limit : `@fastify/rate-limit` sur `/auth/login` uniquement, réponse au **format d'erreur unique**.
- Vérifiez l'authentification **avant** de lire et valider le corps (hook `onRequest`).

## Étape 2 — WebSocket authentifié (15 min)

```
ws://localhost:3000/ws?token=<jwt>
```

- Le joueur est celui du champ `sub` **du jeton vérifié** ; jamais une valeur choisie par le client.
- `?playerId=` est **refusé**, comme un jeton absent, invalide ou expiré : fermeture **4401**.
- Un navigateur ne peut pas ajouter d'en-tête `Authorization` à un WebSocket : c'est pour cela que le
  jeton passe dans l'URL (attention aux journaux qui enregistrent les URL).

Si vous avez isolé l'identification au TP4, il n'y a qu'elle à remplacer.

## Étape 3 — Anti-triche (15 min)

- Seuls les **participants** peuvent accepter, refuser ou déclarer (`NOT_PARTICIPANT`) — vérifiez que
  c'est bien le joueur **authentifié** qui est utilisé, jamais un id lu dans le message.
- Les résultats contestés sont gérés depuis le TP4 ; vérifiez le délai de déclaration.
- **Spam de file** : au plus **10 `queue:join` / `queue:leave` par période glissante de 30 s** et par
  joueur ; au-delà, `{ type: 'error', code: 'RATE_LIMITED' }` et l'action n'est pas exécutée. La
  limite suit le **joueur**, pas la connexion (se reconnecter ne la remet pas à zéro).

## Étape 4 — Configuration, arrêt propre, Docker (15 min)

- `src/config.ts` : `loadConfig(env = process.env)` → `{ port (3000), dbPath ('./data/arena.db'),
  jwtSecret (obligatoire, ≥ 32 caractères), logLevel ('info') }` à partir de `PORT`, `DB_PATH`,
  `JWT_SECRET`, `LOG_LEVEL`. Lève une `ConfigError` qui liste **tous** les problèmes d'un coup.
- `src/server.ts` : charge la configuration (et un éventuel `.env` en développement), active
  l'authentification, écoute ; sur `SIGINT` / `SIGTERM`, appelle `app.close()`.
- `app.close()` : arrête le moteur, ferme les WebSocket avec le code **1001**, termine les flux SSE,
  ferme la base. Il doit se terminer rapidement même avec des clients connectés.
- `Dockerfile` **multi-stage** : `node:24-alpine`, `pnpm install --prod`, `USER node` ;
  `.dockerignore` (au moins `node_modules`).

```bash
docker build -t arena .
docker run --rm -p 3000:3000 -e JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))") arena
```

## Étape 5 — Dashboard spectateur, partie 2 (15 min)

Suivez [Dashboard spectateur (React)](./dashboard-react), **section « TP6 — variations d'Elo et
robustesse »** : variations d'Elo, état dérivé, absence de fuite (StrictMode). Puis
`pnpm verify:dashboard`.

## Démo (5 min par binôme)

1. Serveur en mode authentifié, client ouvert dans deux navigateurs, dashboard spectateur projeté.
2. `pnpm bots -- --count 200 --auth --cheaters 0.02` : la classe joue contre les bots.
3. Montrez un refus (pénalité), un match contesté (tricheur), l'import d'un historique, le classement
   et les statistiques de file en direct.
4. Une question individuelle suit (event loop, concurrence, streams, workers, sécurité…).

## Jalon

```bash
pnpm verify          # tout, du TP1 au TP6
pnpm verify:dashboard
pnpm typecheck && pnpm lint && pnpm test
```

## Pièges classiques

- Comparer deux empreintes avec `===` (fuite d'information temporelle) ou stocker le mot de passe en
  clair.
- Croire l'en-tête du JWT (`alg: none`) : imposez HS256.
- Accepter `playerId` dans les messages WebSocket : le joueur, c'est la connexion authentifiée.
- Un `JWT_SECRET` par défaut dans le code « pour que ça marche » : le serveur doit refuser de démarrer.
- `docker run` en root, ou une image qui embarque le `node_modules` de développement et le fichier `.env`.
- Oublier que la limite de connexion est **par IP** : derrière un proxy, toute la promo partage la
  même IP (`trustProxy`).

## Bonus

- Rôle `admin` (dans le JWT) requis pour `/admin/import`.
- Jeton de rafraîchissement, révocation à la déconnexion.
- Reprise après redémarrage : snapshot de la file et des matchs en cours.
- Plusieurs instances derrière un bus Redis pub/sub avec une file partagée.
- Test de charge (autocannon + simulateur) et courbe du temps d'attente moyen selon le nombre de
  joueurs.
