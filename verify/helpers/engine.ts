// Outils pour piloter VOTRE moteur depuis les vérifications (boîte noire).
import type { TestContext } from 'node:test';
import type { EventEmitter } from 'node:events';
import { check, importExport, show } from './index.ts';

export type Mode = '1v1' | '2v2';

export interface EngineLike extends EventEmitter {
  start(): void;
  stop(): void;
  tick(): Promise<void>;
  joinQueue(playerId: string, elo: number, mode: Mode): void;
  leaveQueue(playerId: string): void;
  accept(matchId: string, playerId: string): void;
  decline(matchId: string, playerId: string): void;
  report(matchId: string, playerId: string, result: 'win' | 'loss' | 'draw'): void;
  disconnect(playerId: string): void;
  getPlayerState(playerId: string): string;
  getQueueStats(): Record<Mode, { waiting: number; avgWaitMs: number }>;
}

export const ENGINE_EVENTS = [
  'queue:joined',
  'queue:left',
  'match:found',
  'match:started',
  'match:cancelled',
  'match:finished',
  'match:disputed',
] as const;

export interface Recorded {
  name: string;
  payload: any;
}

export interface EngineHarness {
  engine: EngineLike;
  events: Recorded[];
  of(name: string): any[];
  /** Avance l'horloge simulée. */
  advance(ms: number): void;
  /** Laisse s'exécuter les promesses en attente. */
  flush(): Promise<void>;
}

/**
 * Crée un moteur avec une horloge simulée (mock.timers : setTimeout, setInterval,
 * Date) qui démarre à 0. Les événements émis sont enregistrés.
 */
export async function engineHarness(t: TestContext, options: Record<string, number> = {}, mockTime = true): Promise<EngineHarness> {
  const Engine = await importExport<new (o?: Record<string, number>) => EngineLike>(
    'engine/matchmaking-engine.ts',
    'MatchmakingEngine',
  );
  if (mockTime) t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 });
  const engine = new Engine(options);
  const events: Recorded[] = [];
  for (const name of ENGINE_EVENTS) engine.on(name, (payload: unknown) => events.push({ name, payload }));
  t.after(() => {
    try {
      engine.stop();
    } catch {
      // stop() non implémenté : sans importance ici.
    }
  });
  return {
    engine,
    events,
    of: (name) => events.filter((e) => e.name === name).map((e) => e.payload),
    advance: (ms) => t.mock.timers.tick(ms),
    flush: async () => {
      for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r));
    },
  };
}

/** Vérifie qu'un appel lève une EngineError avec le code attendu. */
export function expectEngineError(fn: () => unknown, code: string, what: string, indice?: string): void {
  let error: any;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  if (typeof error?.message === 'string' && error.message.startsWith('TODO(')) throw error;
  check(
    error && error.code === code,
    `${what} → EngineError de code '${code}' (obtenu : ${error ? `${error.name ?? 'Error'} code=${show(error.code)} « ${error.message} »` : 'aucune erreur'})`,
    indice ?? 'throw new EngineError(code, message) ; la propriété `code` est vérifiée.',
  );
}

export const sameSet = (a: unknown[] | undefined, b: unknown[]): boolean =>
  Array.isArray(a) && a.length === b.length && b.every((x) => a.includes(x));
