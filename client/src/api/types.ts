// Types du contrat Arena (docs/contrat/openapi.yaml et docs/contrat/protocole-temps-reel.md).

export type Mode = '1v1' | '2v2';
export type Score = 0 | 0.5 | 1;
export type Result = 'win' | 'loss' | 'draw';

export interface Player {
  id: string;
  name: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  disputes: number;
}

export interface PlayerSummary {
  id: string;
  name: string;
  elo: number;
}

export interface LeaderboardEntry {
  rank: number;
  id: string;
  name: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface MatchRecord {
  id: string;
  mode: Mode;
  teamA: string[];
  teamB: string[];
  scoreA: Score | null;
  status: 'finished' | 'disputed';
  playedAt: string;
  eloChanges: Record<string, { before: number; after: number }>;
}

/** Données de l'événement SSE `queue` (GET /events/queue). */
export type QueueStats = Record<Mode, { waiting: number; avgWaitMs: number }>;

export interface ApiErrorBody {
  error: { code: string; message: string };
}

// --- WebSocket : client -> serveur ---------------------------------------
export type ClientMessage =
  | { type: 'queue:join'; mode: Mode }
  | { type: 'queue:leave' }
  | { type: 'match:accept'; matchId: string }
  | { type: 'match:decline'; matchId: string }
  | { type: 'match:report'; matchId: string; result: Result };

// --- WebSocket : serveur -> client ---------------------------------------
export interface MatchFoundMessage {
  type: 'match:found';
  matchId: string;
  mode: Mode;
  teamA: PlayerSummary[];
  teamB: PlayerSummary[];
  yourTeam: 'A' | 'B';
  expiresAt: string;
}

export type ServerMessage =
  | { type: 'welcome'; player: Player }
  | { type: 'queue:joined'; mode: Mode }
  | { type: 'queue:left'; reason: 'left' | 'disconnected' | 'matched' }
  | MatchFoundMessage
  | { type: 'match:started'; matchId: string }
  | { type: 'match:cancelled'; matchId: string; reason: 'declined' | 'timeout'; requeued: boolean; penaltyUntil?: string }
  | { type: 'match:finished'; matchId: string; result: Result; eloBefore: number; eloAfter: number }
  | { type: 'match:disputed'; matchId: string }
  | { type: 'error'; code: string; message: string };
