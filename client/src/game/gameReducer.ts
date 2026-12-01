// Machine à états du joueur côté client, pilotée par les messages du serveur.
//
//   idle ──queue:join──▶ queued ──match:found──▶ found ──match:started──▶ playing
//    ▲                     ▲                       │                        │
//    │                     └── match:cancelled ────┤ (requeued: true)       │
//    └──────────────────── match:cancelled ────────┘ (requeued: false)      │
//    └──────────────────── match:finished / match:disputed ─────────────────┘
import type { MatchFoundMessage, Mode, Player, Result, ServerMessage } from '../api/types.ts';

export type Phase =
  | { kind: 'idle' }
  | { kind: 'queued'; mode: Mode; since: number }
  | { kind: 'found'; match: MatchFoundMessage; accepted: boolean; queuedSince: number }
  | { kind: 'playing'; match: MatchFoundMessage; reported: Result | null };

export type Outcome =
  | { kind: 'finished'; result: Result; eloBefore: number; eloAfter: number }
  | { kind: 'disputed' }
  | { kind: 'cancelled'; reason: 'declined' | 'timeout'; requeued: boolean };

export interface GameState {
  player: Player | null;
  phase: Phase;
  /** Issue du dernier match (affichée jusqu'au suivant). */
  outcome: Outcome | null;
  /** Fin de pénalité (timestamp ms) après un refus ou une expiration. */
  penaltyUntil: number | null;
}

export type GameAction =
  | { type: 'server'; msg: ServerMessage; now: number }
  | { type: 'accepted' }
  | { type: 'reported'; result: Result }
  | { type: 'player'; player: Player }
  | { type: 'reset' };

export const initialGameState: GameState = { player: null, phase: { kind: 'idle' }, outcome: null, penaltyUntil: null };

export function gameReducer(state: GameState, action: GameAction): GameState {
  switch (action.type) {
    case 'reset':
      return initialGameState;
    case 'player':
      return { ...state, player: action.player };
    case 'accepted':
      return state.phase.kind === 'found' ? { ...state, phase: { ...state.phase, accepted: true } } : state;
    case 'reported':
      return state.phase.kind === 'playing' ? { ...state, phase: { ...state.phase, reported: action.result } } : state;
    case 'server':
      return onServerMessage(state, action.msg, action.now);
  }
}

function onServerMessage(state: GameState, msg: ServerMessage, now: number): GameState {
  const { phase } = state;
  switch (msg.type) {
    case 'welcome':
      // (re)connexion : le serveur ne renvoie pas l'état de la file, on repart de « idle ».
      return { ...state, player: msg.player, phase: { kind: 'idle' } };
    case 'queue:joined':
      return { ...state, phase: { kind: 'queued', mode: msg.mode, since: now }, outcome: null };
    case 'queue:left':
      // 'matched' : un match:found arrive juste après, on ne change rien.
      return msg.reason === 'matched' ? state : { ...state, phase: { kind: 'idle' } };
    case 'match:found':
      return {
        ...state,
        outcome: null,
        phase: { kind: 'found', match: msg, accepted: false, queuedSince: phase.kind === 'queued' ? phase.since : now },
      };
    case 'match:started':
      if (phase.kind !== 'found' || phase.match.matchId !== msg.matchId) return state;
      return { ...state, phase: { kind: 'playing', match: phase.match, reported: null } };
    case 'match:cancelled': {
      const outcome: Outcome = { kind: 'cancelled', reason: msg.reason, requeued: msg.requeued };
      const penaltyUntil = msg.penaltyUntil ? Date.parse(msg.penaltyUntil) : state.penaltyUntil;
      if (msg.requeued && phase.kind === 'found') {
        // retour en file, avec l'ancienne date d'entrée
        return { ...state, outcome, penaltyUntil, phase: { kind: 'queued', mode: phase.match.mode, since: phase.queuedSince } };
      }
      return { ...state, outcome, penaltyUntil, phase: { kind: 'idle' } };
    }
    case 'match:finished': {
      const player = state.player ? { ...state.player, elo: msg.eloAfter } : null;
      return {
        ...state,
        player,
        phase: { kind: 'idle' },
        outcome: { kind: 'finished', result: msg.result, eloBefore: msg.eloBefore, eloAfter: msg.eloAfter },
      };
    }
    case 'match:disputed':
      return { ...state, phase: { kind: 'idle' }, outcome: { kind: 'disputed' } };
    case 'error':
      // Les erreurs sont affichées par GamePage (notification) ; l'état ne change pas.
      return state;
  }
}
