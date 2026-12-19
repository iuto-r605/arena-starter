// Moteur de matchmaking (file et tick au TP1, ready check et résultats au TP4) : TypeScript pur, sans réseau ni base de données.
// Règles complètes : docs/regles-metier.md. Signatures imposées : ne les changez pas.
import { EventEmitter } from 'node:events';
import type { Mode, Result, Score } from '../domain/types.ts';

export interface EngineOptions {
  /** Période du tick de matchmaking. */
  tickMs: number;
  /** Durée du ready check. */
  readyCheckMs: number;
  /** Tolérance d'Elo initiale (±). */
  baseTolerance: number;
  /** Élargissement de la tolérance à chaque palier d'attente. */
  toleranceStep: number;
  /** Durée d'un palier d'attente. */
  toleranceStepEveryMs: number;
  /** Tolérance maximale. */
  maxTolerance: number;
  /** Durée de la pénalité d'un joueur qui refuse ou ne répond pas. */
  declinePenaltyMs: number;
  /** Au-delà de cette taille de file, l'appariement s'exécute dans un worker (TP5). */
  workerThreshold: number;
  /** Délai pour que tous déclarent le résultat après match:started ; sinon le match est contesté. */
  reportTimeoutMs: number;
}

export const DEFAULT_ENGINE_OPTIONS: Readonly<EngineOptions> = Object.freeze({
  tickMs: 1000,
  readyCheckMs: 10_000,
  baseTolerance: 50,
  toleranceStep: 50,
  toleranceStepEveryMs: 5000,
  maxTolerance: 400,
  declinePenaltyMs: 30_000,
  workerThreshold: 500,
  reportTimeoutMs: 120_000,
});

export type EngineErrorCode =
  | 'ALREADY_IN_QUEUE'
  | 'IN_MATCH'
  | 'PENALIZED'
  | 'NOT_IN_QUEUE'
  | 'MATCH_NOT_FOUND'
  | 'NOT_PARTICIPANT'
  | 'MATCH_NOT_STARTED'
  | 'ALREADY_REPORTED';

export class EngineError extends Error {
  readonly code: EngineErrorCode;

  constructor(code: EngineErrorCode, message: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

export type PlayerState = 'idle' | 'queued' | 'ready_check' | 'in_match' | 'penalized';

// Charges utiles des événements émis par le moteur.
export interface MatchFoundEvent {
  matchId: string;
  mode: Mode;
  teamA: string[];
  teamB: string[];
  /** Fin du ready check : Date.now() + readyCheckMs (en ms). */
  expiresAt: number;
}
export interface MatchCancelledEvent {
  matchId: string;
  declined: string[];
  timedOut: string[];
  requeued: string[];
}
export interface MatchFinishedEvent {
  matchId: string;
  mode: Mode;
  teamA: string[];
  teamB: string[];
  scoreA: Score;
}
export interface MatchDisputedEvent {
  matchId: string;
  mode: Mode;
  teamA: string[];
  teamB: string[];
}

/** Carte des événements : on()/emit() sont typés grâce à EventEmitter<EngineEvents>. */
export interface EngineEvents {
  'queue:joined': [{ playerId: string; mode: Mode }];
  'queue:left': [{ playerId: string; mode: Mode; reason: 'left' | 'disconnected' | 'matched' }];
  'match:found': [MatchFoundEvent];
  'match:started': [{ matchId: string }];
  'match:cancelled': [MatchCancelledEvent];
  'match:finished': [MatchFinishedEvent];
  'match:disputed': [MatchDisputedEvent];
}

export class MatchmakingEngine extends EventEmitter<EngineEvents> {
  readonly options: EngineOptions;

  constructor(options: Partial<EngineOptions> = {}) {
    super();
    this.options = { ...DEFAULT_ENGINE_OPTIONS, ...options };
  }

  /** Lance le tick périodique (toutes les tickMs). */
  start(): void {
    throw new Error('TODO(TP1): implémenter start');
  }

  /** Arrête le tick et tous les timers du moteur. */
  stop(): void {
    throw new Error('TODO(TP1): implémenter stop');
  }

  /** Forme les matchs de toutes les files (async à cause du worker en TP5). */
  async tick(): Promise<void> {
    throw new Error('TODO(TP1): implémenter tick');
  }

  /** EngineError : ALREADY_IN_QUEUE | IN_MATCH | PENALIZED */
  joinQueue(_playerId: string, _elo: number, _mode: Mode): void {
    throw new Error('TODO(TP1): implémenter joinQueue');
  }

  /** EngineError : NOT_IN_QUEUE */
  leaveQueue(_playerId: string): void {
    throw new Error('TODO(TP1): implémenter leaveQueue');
  }

  /** EngineError : MATCH_NOT_FOUND | NOT_PARTICIPANT */
  accept(_matchId: string, _playerId: string): void {
    throw new Error('TODO(TP4): implémenter accept');
  }

  /** EngineError : MATCH_NOT_FOUND | NOT_PARTICIPANT */
  decline(_matchId: string, _playerId: string): void {
    throw new Error('TODO(TP4): implémenter decline');
  }

  /** EngineError : MATCH_NOT_FOUND | NOT_PARTICIPANT | MATCH_NOT_STARTED | ALREADY_REPORTED */
  report(_matchId: string, _playerId: string, _result: Result): void {
    throw new Error('TODO(TP4): implémenter report');
  }

  /** En file → retiré ; en ready check → compte comme un refus. */
  disconnect(_playerId: string): void {
    throw new Error('TODO(TP4): implémenter disconnect');
  }

  getPlayerState(_playerId: string): PlayerState {
    throw new Error('TODO(TP1): implémenter getPlayerState');
  }

  getQueueStats(): Record<Mode, { waiting: number; avgWaitMs: number }> {
    throw new Error('TODO(TP1): implémenter getQueueStats');
  }
}
