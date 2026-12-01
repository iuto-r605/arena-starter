# Arena — serveur de matchmaking

Projet de TP du module **R6.05 — Développement avancé NodeJS** (BUT 3).
Vous construisez, du TP1 au TP6, le back-end d'un jeu compétitif fictif : file d'attente,
moteur de matchmaking, ready check, Elo, temps réel, imports massifs, sécurité.

Les **énoncés** sont dans `docs/` (site VitePress) : `pnpm docs:dev` puis http://localhost:5173.

## Récupérer votre dépôt (au début du TP1, en binôme)

Un seul membre du binôme crée le dépôt :

1. En haut de cette page GitHub : **Use this template → Create a new repository**.
2. Propriétaire : **votre compte** ; nom : `r605-arena` ; visibilité : **Private**.
3. **Settings → Collaborators → Add people** : ajoutez votre **binôme** et le compte GitHub de
   l'enseignant (indiqué sur CELENE). Votre binôme accepte l'invitation reçue par e-mail.

Puis **chacun** des deux remplit le **formulaire d'inscription sur CELENE** avec la même URL de dépôt.

Chaque push lance `pnpm verify` dans l'onglet **Actions** : c'est ce que l'enseignant consulte pour
suivre votre avancement. Ne désactivez pas les Actions et ne modifiez pas `verify/`.

## Démarrage

Prérequis : **Node 24**, **pnpm** (`corepack enable`), git.

```bash
pnpm install          # installe le serveur et le client (workspace pnpm)
pnpm dev              # serveur en mode watch sur http://localhost:3000
pnpm client           # client web (React) sur http://localhost:8080
pnpm verify tp1       # vérifie votre avancement
```

Le TypeScript est exécuté **directement par Node** (type stripping) : pas de build.
Conséquences : imports avec l'extension `.ts`, `import type` pour les types, pas d'`enum`,
pas de *parameter properties* (`constructor(private x)`).

## Ce qui est fourni

| Chemin | Contenu |
|---|---|
| `src/` | Squelette : types du domaine, signatures imposées (stubs `TODO(TPn)`), `app.ts` minimal |
| `docs/` | Énoncés, règles métier, contrat d'API (`docs/contrat/`), documentation des outils |
| `client/` | Client web React + Vite (joueur) ; vous y coderez le **dashboard spectateur** |
| `tools/` | Simulateur de bots, générateur d'historique CSV, faux serveur (`pnpm mock`) |
| `verify/`, `scripts/verify.ts` | Suites de vérification (ne pas modifier) |
| `test/` | **Vos** tests (`pnpm test`) |

## Vérifier son travail

```bash
pnpm verify tp3          # TP1 → TP3 (cumulatif : détecte les régressions)
pnpm verify              # toutes les suites
pnpm verify --only tp3   # uniquement le TP3 (c'est ce qu'utilise l'autograding)
pnpm verify:dashboard    # dashboard spectateur (client React)
```

Chaque point affiche ✅ ou ❌ ; un ❌ indique ce qui est **attendu** et donne un **indice**.
Un point « Pas encore implémenté » correspond à une fonction encore en `TODO`.

Les suites `verify` ne sont **pas** la note : l'enseignant dispose de tests d'évaluation plus
complets (cas limites, concurrence, charge). Coder « juste pour passer verify » ne suffit pas.

## Scripts

| Script | Rôle |
|---|---|
| `pnpm dev` / `pnpm start` | Serveur (watch / normal) |
| `pnpm test` | Vos tests (`node --test`) |
| `pnpm typecheck` / `pnpm lint` | Vérification des types / ESLint |
| `pnpm seed [chemin.db]` | Joueurs de démo (TP2) |
| `pnpm import:history <fichier.csv>` | Import d'un historique (TP5) |
| `pnpm generate:history -- --matches 500000 --players 5000 --out data/history.csv` | Génère un historique |
| `pnpm bots -- --count 200` | Simulateur de bots (voir `docs/outils.md`) |
| `pnpm mock` | Faux serveur conforme au contrat (pour tester le client) |
| `pnpm client` / `pnpm client:build` | Client web |
| `pnpm docs:dev` / `pnpm docs:build` | Énoncés |

## Intégration continue

- GitHub : `.github/workflows/verify.yml` (**Arena - Verify**) : serveur (`pnpm verify`) et
  dashboard (`pnpm verify:dashboard`). L'enseignant relève le résultat du dernier passage sur votre
  branche principale.
- GitLab : `.gitlab-ci.yml`.

## Organisation

Travail en **binôme**, sur un seul dépôt du TP1 au TP6. Commitez souvent, avec des messages clairs.
Le code doit rester **lisible et en couches** (routes → services → repositories) : la qualité
compte dans l'évaluation (voir `docs/sujet.md`).
