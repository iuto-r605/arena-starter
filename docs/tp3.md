# TP3 — Persistance SQLite et tests

::: info En bref
**Durée** : 1h30 · **Brique réutilisée** : TD3 (`openDatabase`, `migrate`, repository SQLite,
transaction, harnais de tests) · **Jalon** : `pnpm test` vert ; données conservées après
redémarrage ; `pnpm verify tp3` vert.
:::

## Objectifs

- Remplacer les repositories en mémoire par des repositories **SQLite** (`node:sqlite`), **sans
  modifier les services ni les routes**.
- Versionner le schéma avec des **migrations**.
- Enregistrer un match et mettre à jour les Elo **dans une transaction**.
- Écrire **vos propres tests** (unitaires et d'intégration).

## Étape 1 — Ouverture et migrations (20 min)

Reprenez du TD3 :

- `openDatabase(path)` : `new DatabaseSync(path)`, `PRAGMA foreign_keys = ON` (et, pour un fichier,
  `PRAGMA journal_mode = WAL`) ; créez le dossier parent si besoin ;
- `migrate(db)` : applique dans l'ordre les fichiers `migrations/NNN_nom.sql` pas encore appliqués,
  en les notant dans une table `schema_migrations(version, applied_at)`.

Écrivez `migrations/001_init.sql`. Le schéma est **libre**, à une contrainte près : une table
**`players`** avec une colonne **`id`** (les vérifications s'en servent). Pensez à :

- l'unicité du nom (`UNIQUE`) ;
- la représentation des **équipes** (un match a 2 à 4 participants) : une table de participations
  `(match, joueur, équipe, Elo avant, Elo après)` est plus simple à requêter qu'une colonne par joueur ;
- l'**historique Elo** : faut-il une table dédiée, ou peut-on le déduire des participations ?
- les **index** utiles au classement (`ORDER BY elo DESC, name`) et à l'historique d'un joueur.

```
players ──< participations >── matches
```

## Étape 2 — Repositories SQLite (30 min)

Implémentez les mêmes interfaces qu'au TP2 avec des **requêtes préparées** (`db.prepare`, créées une
seule fois). Puis branchez-les dans `buildApp` :

```ts
buildApp({ db: ':memory:' })        // base en mémoire (défaut, idéal pour les tests)
buildApp({ db: './data/arena.db' }) // fichier
buildApp({ db: instanceDatabaseSync })
```

- Si `buildApp` ouvre lui-même la base (chemin), il la **ferme** à l'arrêt (hook `onClose`) ; si on
  lui passe une instance, c'est l'appelant qui la ferme.
- Les migrations sont appliquées au démarrage : relancer le serveur sur une base existante ne doit
  rien casser.
- Le classement est paginé **en SQL** (`LIMIT` / `OFFSET`, `COUNT(*)`), pas en JavaScript.
- L'unicité du nom est garantie par la **contrainte `UNIQUE`** : interceptez l'erreur SQLite pour
  la transformer en `409 CONFLICT`. Un simple `SELECT` préalable ne suffit pas (deux requêtes
  simultanées pourraient passer toutes les deux).

## Étape 3 — Transaction (15 min)

L'enregistrement d'un match fait plusieurs écritures : insertion du match et des participations,
mise à jour de chaque joueur. Elles doivent réussir **toutes ou aucune** :

```ts
db.exec('BEGIN');
try {
  // lire les Elo, calculer, insérer, mettre à jour…
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}
```

::: warning Pas d'`await` dans une transaction
`node:sqlite` est synchrone. Si vous placez un `await` entre `BEGIN` et `COMMIT`, d'autres requêtes
s'exécutent **dans votre transaction** pendant l'attente. Lisez les Elo **à l'intérieur** de la
transaction : les lire avant, puis écrire après un `await`, perdrait des mises à jour si deux matchs
du même joueur arrivent en même temps.
:::

La vérification installe un *trigger* SQLite qui fait échouer la mise à jour d'un joueur, puis
contrôle que **rien** n'a changé (Elo, matchs, historique) et que la base reste utilisable.
Mettez donc les joueurs à jour avec `UPDATE players …`.

## Étape 4 — Données de démo et tests (25 min)

- `pnpm seed [chemin.db]` (fichier `src/cli/seed.ts`) : crée une vingtaine de joueurs de démo et
  quelques matchs. Le chemin de la base est le **premier argument** (défaut : `DB_PATH` ou
  `./data/arena.db`). Le script doit pouvoir être relancé sans erreur.
- Dans `test/`, écrivez **au moins 5 tests** (`node:test` + `node:assert/strict`) :
  - unitaires : `computeElo`, `computeTeamElo` (somme conservée, cas limites) ;
  - intégration : `buildApp({ db: ':memory:' })` + `app.inject` (création, match, classement, erreurs) ;
  - repository : l'atomicité de l'enregistrement d'un match.

Chaque test a **sa propre base** : aucune dépendance entre tests.

## Jalon

```bash
pnpm test
pnpm verify tp3
pnpm seed && pnpm dev     # puis redémarrez : les joueurs sont toujours là
```

## Pièges classiques

- Une transaction ouverte et jamais terminée (exception non rattrapée avant `COMMIT` / `ROLLBACK`) :
  toutes les écritures suivantes échouent (« cannot start a transaction within a transaction »).
- Compter sur les clés étrangères avec un autre outil que `node:sqlite` : SQLite seul ne les applique pas par défaut, alors que
  `DatabaseSync` les active. Le `PRAGMA foreign_keys = ON` rend ce choix explicite.
- Préparer les requêtes à chaque appel : correct mais lent ; préparez-les une fois.
- Les valeurs `REAL` de SQLite : `0.5` est bien relu comme `0.5`, mais vérifiez vos `CHECK`.
- Tests qui partagent un fichier de base : ils passent seuls et échouent ensemble.

## Bonus

- `GET /players/:id/matches?limit=&before=` (pagination par curseur).
- Une migration `002_…` qui ajoute un index, et un test qui vérifie qu'une base créée avec la seule
  migration 001 est correctement mise à niveau.
- Mesurer le temps d'insertion de 10 000 matchs avec et sans transaction englobante.
