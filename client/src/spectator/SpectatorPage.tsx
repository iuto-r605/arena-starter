import { StatusBadge } from '../components/StatusBadge.tsx';
import { API_URL } from '../config.ts';
import { LeaderboardTable } from './LeaderboardTable.tsx';
import { QueueStatsPanel } from './QueueStatsPanel.tsx';
import { useLiveLeaderboard } from './useLiveLeaderboard.ts';
import { useQueueStats } from './useQueueStats.ts';

/**
 * Dashboard spectateur (#/spectateur) : file d'attente et classement en direct.
 *
 * TODO(TP4) — assembler la page (structure conseillée, classes déjà stylées) :
 *
 *   <main className="spectator">
 *     <section className="card">
 *       <h2>File d'attente <StatusBadge status={…} /></h2>
 *       <QueueStatsPanel stats={…} />
 *     </section>
 *     <section className="card">
 *       <h2>Classement en direct <StatusBadge status={…} /></h2>
 *       (heure de la dernière mise à jour si lastUpdate n'est pas null)
 *       <LeaderboardTable entries={…} />
 *     </section>
 *   </main>
 *
 * Les données viennent de useLiveLeaderboard(API_URL) et useQueueStats(API_URL).
 */
export function SpectatorPage() {
  // Imports gardés pour vous : supprimez ces lignes une fois la page écrite.
  void [StatusBadge, API_URL, LeaderboardTable, QueueStatsPanel, useLiveLeaderboard, useQueueStats];

  return (
    <main className="spectator">
      <section className="card">
        <h2>Dashboard spectateur</h2>
        <p className="todo">
          À implémenter (TP4 puis TP6) : voir <code>docs/dashboard-react.md</code> et les TODO de <code>client/src/spectator/</code>.
          Vérification : <code>pnpm --dir client verify</code>.
        </p>
      </section>
    </main>
  );
}
