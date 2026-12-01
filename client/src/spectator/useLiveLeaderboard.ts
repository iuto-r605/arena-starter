import type { LeaderboardEntry } from '../api/types.ts';
import type { SseStatus } from '../hooks/useSse.ts';

/** Ligne du classement enrichie de la variation d'Elo depuis l'événement précédent. */
export interface LiveEntry extends LeaderboardEntry {
  /** elo − elo du même joueur dans l'événement `leaderboard` précédent (0 s'il n'y figurait pas). */
  delta: number;
}

export interface LiveLeaderboard {
  entries: LiveEntry[];
  status: SseStatus;
  lastUpdate: Date | null;
}

/**
 * Classement en direct via le flux SSE GET {apiUrl}/events/leaderboard.
 * Énoncé complet : docs/dashboard-react.md. Vérification : pnpm --dir client verify
 *
 * TODO(TP4) — connexion au flux
 *   1. Trois états (useState) : entries (LiveEntry[], vide au départ),
 *      status ('connecting' au départ), lastUpdate (null au départ).
 *   2. Dans un useEffect dépendant de [apiUrl] :
 *        - créer `new EventSource(`${apiUrl}/events/leaderboard`)` ;
 *        - écouter l'événement NOMMÉ 'leaderboard' avec addEventListener
 *          (le serveur envoie `event: leaderboard` : `onmessage` ne le reçoit PAS) ;
 *        - à chaque événement : JSON.parse(ev.data) → LeaderboardEntry[],
 *          setEntries(… avec delta: 0 pour l'instant), setLastUpdate(new Date()) ;
 *        - onopen → status 'open' ; onerror → status 'error'
 *          (EventSource se reconnecte tout seul, inutile de le recréer) ;
 *        - RENVOYER une fonction de nettoyage qui ferme le flux (source.close()).
 *
 * TODO(TP6) — variations d'Elo
 *   3. Mémoriser l'Elo de chaque joueur au dernier événement dans un useRef
 *      (Map<id, elo>) : ce n'est pas affiché, donc pas besoin d'un état.
 *   4. delta = elo − elo précédent du même joueur (0 s'il était absent).
 *
 * Ne pas réutiliser src/hooks/useSse.ts : le but est d'écrire l'effet soi-même.
 */
export function useLiveLeaderboard(apiUrl: string): LiveLeaderboard {
  void apiUrl; // TODO(TP4) : à supprimer quand apiUrl sera utilisé
  return { entries: [], status: 'connecting', lastUpdate: null };
}
