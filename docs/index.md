---
layout: home

hero:
  name: Arena
  text: Un serveur de matchmaking en Node.js
  tagline: "Projet de TP — R6.05 Développement avancé NodeJS (BUT 3)"
  actions:
    - theme: brand
      text: Lire le sujet
      link: /sujet
    - theme: alt
      text: Commencer le TP1
      link: /tp1
    - theme: alt
      text: Règles métier
      link: /regles-metier

features:
  - title: Un vrai back-end Node
    details: "File d'attente en mémoire, tick périodique, timers annulables, concurrence, temps réel, streams et workers."
  - title: Des briques de TD réutilisées
    details: "Chaque TD produit une brique (Elo, API, SQLite, ready check, SSE, import CSV, auth) intégrée telle quelle au TP suivant."
  - title: Auto-vérification
    details: "pnpm verify tpN : une checklist ✅/❌ qui dit ce qui est attendu et donne un indice, sans jamais donner la solution."
  - title: Client et bots fournis
    details: "Un client web React, un simulateur de bots et un faux serveur conforme au contrat : vous ne codez que le serveur (et un dashboard)."
---

## Les six séances

| TP | Objectif | Jalon |
|---|---|---|
| [TP1](./tp1) | Elo 1v1 et 2v2, file d'attente et tick du moteur | `pnpm verify tp1` |
| [TP2](./tp2) | API REST en mémoire, dashboard React (partie 1) | `pnpm verify tp2` |
| [TP3](./tp3) | Persistance SQLite, transactions, migrations, tests | `pnpm verify tp3` |
| [TP4](./tp4) | Ready check et résultats, WebSocket et SSE | `pnpm verify tp4` |
| [TP5](./tp5) | Import de 500 000 matchs en stream, worker d'appariement | `pnpm verify tp5` |
| [TP6](./tp6) | Authentification, anti-triche, Docker, dashboard (partie 2), démo | `pnpm verify tp6` |
