// Construction de l'application Fastify, SANS écouter (testable avec app.inject
// ou app.listen({ port: 0 })). C'est server.ts qui écoute.
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineOptions } from './engine/matchmaking-engine.ts';

export interface AppOptions {
  /** TP2 : base SQLite déjà ouverte, ou chemin (défaut ':memory:'). Ignorée au TP1. */
  db?: DatabaseSync | string;
  /** TP6 : active l'authentification. Sans cette option : mode sans authentification. */
  auth?: { jwtSecret: string };
  /** TP4 : options du moteur de matchmaking (les tests accélèrent le tick). */
  engine?: Partial<EngineOptions>;
}

export function buildApp(_options: AppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: false });

  // Le client web (http://localhost:8080) appelle l'API depuis une autre origine.
  app.register(cors, { origin: 'http://localhost:8080' });
  // Support des routes WebSocket (option { websocket: true }, TP4).
  app.register(websocket);

  app.register(async (instance) => {
    instance.get('/health', async () => ({ status: 'ok' }));
    // TODO(TP1): gestionnaire d'erreurs au format unique, routes /players, /matches, /leaderboard…
  });

  return app;
}
