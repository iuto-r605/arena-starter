import type { LiveEntry } from './useLiveLeaderboard.ts';

interface Props {
  entries: LiveEntry[];
  /** Id d'un joueur à mettre en évidence (facultatif). */
  highlightId?: string;
}

/**
 * Tableau du classement en direct.
 *
 * TODO(TP4)
 *   - Si entries est vide : <p className="muted">Aucun joueur pour le moment.</p>
 *   - Sinon un <table className="leaderboard"> : en-tête (Rang, Joueur, Elo, Variation, V/D/N)
 *     puis une ligne <tr> par joueur, TRIÉE PAR RANG croissant.
 *   - Trier une COPIE ([...entries].sort(…)) : ne jamais modifier une prop.
 *   - key = e.id (pas l'index) : React réutilise la ligne d'un joueur qui change de rang.
 *   - Le tri ne doit être refait que si `entries` change : useMemo.
 *
 * TODO(TP6) — mise en évidence des variations
 *   - Colonne « Variation » : <EloDelta delta={e.delta} /> (src/components/EloDelta.tsx)
 *     seulement si delta !== 0.
 *   - Classe CSS sur la ligne : 'changed-up' si delta > 0, 'changed-down' si delta < 0
 *     (animations déjà prévues dans styles.css), 'me' si e.id === highlightId.
 */
export function LeaderboardTable({ entries, highlightId }: Props) {
  void entries;
  void highlightId;
  return <p className="todo">À implémenter (TP4) : LeaderboardTable — voir docs/dashboard-react.md</p>;
}
