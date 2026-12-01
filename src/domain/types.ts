// Types du domaine Arena (contrat commun : voir docs/regles-metier.md).

export type Mode = '1v1' | '2v2';
/** Score de l'équipe A : 1 = victoire, 0 = défaite, 0.5 = nul. */
export type Score = 0 | 0.5 | 1;
/** Résultat déclaré par un joueur, de son propre point de vue. */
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

export interface MatchRecord {
  id: string;
  mode: Mode;
  teamA: string[];
  teamB: string[];
  /** `null` pour un match contesté. */
  scoreA: Score | null;
  status: 'finished' | 'disputed';
  playedAt: string;
  eloChanges: Record<string, { before: number; after: number }>;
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

export interface EloPoint {
  at: string;
  elo: number;
}

export interface PlayerSummary {
  id: string;
  name: string;
  elo: number;
}

export const MODES: readonly Mode[] = ['1v1', '2v2'];
export const INITIAL_ELO = 1200;
/** Nombre de joueurs par équipe selon le mode. */
export const TEAM_SIZE: Record<Mode, number> = { '1v1': 1, '2v2': 2 };
