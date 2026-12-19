import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';

// Le contrat OpenAPI (docs/contrat/openapi.yaml) est servi tel quel : en dev par
// un petit middleware, au build en le copiant dans le site généré.
const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const openapi = join(docsDir, 'contrat', 'openapi.yaml');

// withMermaid : rendu des blocs ```mermaid (diagrammes de séquence et d'états).
export default withMermaid(defineConfig({
  lang: 'fr-FR',
  title: 'Arena',
  description: 'Projet TP R6.05 — Développement avancé NodeJS : serveur de matchmaking',
  cleanUrls: true,
  // Les liens vers le client local (http://localhost:8080) ne sont pas des pages du site.
  ignoreDeadLinks: 'localhostLinks',
  vite: {
    plugins: [
      {
        name: 'arena-openapi',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (!req.url?.endsWith('/contrat/openapi.yaml') || !existsSync(openapi)) return next();
            res.setHeader('content-type', 'text/yaml; charset=utf-8');
            res.end(readFileSync(openapi));
          });
        },
      },
    ],
  },
  buildEnd(site) {
    if (!existsSync(openapi)) return;
    mkdirSync(join(site.outDir, 'contrat'), { recursive: true });
    copyFileSync(openapi, join(site.outDir, 'contrat', 'openapi.yaml'));
  },
  lastUpdated: false,
  themeConfig: {
    nav: [
      { text: 'Sujet', link: '/sujet' },
      { text: 'Règles métier', link: '/regles-metier' },
      { text: 'TP', link: '/tp1' },
      { text: 'Contrat', link: '/contrat/protocole-temps-reel' },
    ],
    sidebar: [
      {
        text: 'Le projet',
        items: [
          { text: 'Accueil', link: '/' },
          { text: 'Sujet et organisation', link: '/sujet' },
          { text: 'Règles métier', link: '/regles-metier' },
        ],
      },
      {
        text: 'Séances',
        items: [
          { text: 'TP1 — Elo et file d’attente', link: '/tp1' },
          { text: 'TP2 — API REST et dashboard', link: '/tp2' },
          { text: 'TP3 — Persistance SQLite', link: '/tp3' },
          { text: 'TP4 — Ready check et temps réel', link: '/tp4' },
          { text: 'TP5 — Streams et workers', link: '/tp5' },
          { text: 'TP6 — Sécurité et finalisation', link: '/tp6' },
          { text: 'Dashboard spectateur (React)', link: '/dashboard-react' },
        ],
      },
      {
        text: 'Contrat et outils',
        items: [
          { text: 'Protocole temps réel (WS, SSE)', link: '/contrat/protocole-temps-reel' },
          // Fichier brut : servi tel quel depuis docs/public/contrat/openapi.yaml.
          { text: 'API REST (openapi.yaml)', link: '/contrat/openapi.yaml', target: '_blank' },
          { text: 'Outils fournis', link: '/outils' },
        ],
      },
    ],
    outline: { level: [2, 3], label: 'Sur cette page' },
    docFooter: { prev: 'Page précédente', next: 'Page suivante' },
    darkModeSwitchLabel: 'Thème',
    sidebarMenuLabel: 'Menu',
    returnToTopLabel: 'Haut de page',
    search: { provider: 'local' },
  },
}));
