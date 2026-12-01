import type { QueueStats } from '../api/types.ts';

/**
 * Panneau des statistiques de file.
 *
 * TODO(TP4)
 *   - stats === null : <p className="muted">En attente des statistiques…</p>
 *   - Sinon, dans un <div className="queue-panel-grid">, un bloc par mode ('1v1', '2v2') :
 *       <div className="stat" data-testid="queue-1v1"> … </div>
 *     contenant le mode, le nombre de joueurs en attente (stats[mode].waiting)
 *     et l'attente moyenne en secondes avec une décimale : `${(avgWaitMs / 1000).toFixed(1)} s`.
 *     Classes disponibles : stat-label, stat-value, muted.
 *
 * TODO(TP6) — état dérivé
 *   - Un bloc data-testid="queue-total" (classe "stat stat-total") avec le total des joueurs
 *     en file (somme des deux modes). Calculez-le à partir de `stats` (useMemo) :
 *     ne le stockez PAS dans un useState séparé qu'il faudrait garder synchronisé.
 *     Attention : un hook ne s'appelle jamais après un `return` conditionnel.
 */
export function QueueStatsPanel({ stats }: { stats: QueueStats | null }) {
  void stats;
  return <p className="todo">À implémenter (TP4) : QueueStatsPanel — voir docs/dashboard-react.md</p>;
}
