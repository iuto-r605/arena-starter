// Calcul de l'Elo (fonctions pures). Voir docs/regles-metier.md.
import type { Score } from './types.ts';

/** Probabilité de victoire de A face à B (entre 0 et 1). */
export function expectedScore(_ratingA: number, _ratingB: number): number {
  throw new Error('TODO(TP1): implémenter expectedScore (reprenez votre TD1)');
}

/** Nouveaux Elo après un match 1v1 (arrondis à l'entier). */
export function computeElo(_ratingA: number, _ratingB: number, _scoreA: Score, _k = 32): { a: number; b: number } {
  throw new Error('TODO(TP1): implémenter computeElo (reprenez votre TD1)');
}

/**
 * Elo d'équipe : l'Elo d'une équipe est la moyenne de ses joueurs ; chaque
 * joueur reçoit la variation (arrondie) de son équipe.
 */
export function computeTeamElo(_teamA: number[], _teamB: number[], _scoreA: Score, _k = 32): { a: number[]; b: number[] } {
  throw new Error('TODO(TP1): implémenter computeTeamElo');
}
