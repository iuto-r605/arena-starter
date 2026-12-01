import type { QueueStats } from '../api/types.ts';
import type { SseStatus } from '../hooks/useSse.ts';

export interface QueueStatsState {
  stats: QueueStats | null;
  status: SseStatus;
}

/**
 * Statistiques de file via le flux SSE GET {apiUrl}/events/queue
 * (événement nommé `queue`, envoyé à la connexion puis chaque seconde).
 * Données : { "1v1": { waiting, avgWaitMs }, "2v2": { waiting, avgWaitMs } }
 *
 * TODO(TP4)
 *   - stats (null au départ) et status ('connecting' au départ) ;
 *   - useEffect([apiUrl]) : new EventSource(`${apiUrl}/events/queue`),
 *     addEventListener('queue', …) → setStats(JSON.parse(ev.data)),
 *     onopen / onerror → status ;
 *   - nettoyage : fermer le flux.
 * Même structure que useLiveLeaderboard : faites d'abord l'un, puis l'autre.
 */
export function useQueueStats(apiUrl: string): QueueStatsState {
  void apiUrl; // TODO(TP4) : à supprimer quand apiUrl sera utilisé
  return { stats: null, status: 'connecting' };
}
