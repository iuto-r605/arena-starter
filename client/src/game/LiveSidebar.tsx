import { useEffect, useState } from 'react';
import type { Api } from '../api/client.ts';
import type { LeaderboardEntry, QueueStats } from '../api/types.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { useSse } from '../hooks/useSse.ts';

interface Props {
  api: Api;
  apiUrl: string;
  playerId: string | undefined;
}

/**
 * Colonne de droite de l'écran de jeu : stats de file et classement en direct.
 * Avant le TP4 (pas encore de SSE), le classement est relu toutes les 10 s
 * via GET /leaderboard.
 */
export function LiveSidebar({ api, apiUrl, playerId }: Props) {
  const board = useSse<LeaderboardEntry[]>(`${apiUrl}/events/leaderboard`, 'leaderboard');
  const queue = useSse<QueueStats>(`${apiUrl}/events/queue`, 'queue');
  const [polled, setPolled] = useState<LeaderboardEntry[] | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);

  const usePolling = board.status !== 'open' && board.data === null;
  useEffect(() => {
    if (!usePolling) return;
    let cancelled = false;
    const load = () =>
      api.getLeaderboard(1, 20)
        .then((p) => { if (!cancelled) { setPolled(p.items); setPollError(null); } })
        .catch((err: unknown) => { if (!cancelled) setPollError(err instanceof Error ? err.message : String(err)); });
    void load();
    const id = setInterval(load, 10000);
    return () => { cancelled = true; clearInterval(id); };
  }, [api, usePolling]);

  const entries = board.data ?? polled;

  return (
    <aside className="sidebar">
      <section className="card">
        <h2>
          File d'attente <StatusBadge status={queue.status} />
        </h2>
        {queue.data ? (
          <dl className="queue-stats">
            {(['1v1', '2v2'] as const).map((mode) => (
              <div key={mode}>
                <dt>{mode}</dt>
                <dd>
                  <strong>{queue.data![mode]?.waiting ?? 0}</strong> en attente
                  <span className="muted"> · {((queue.data![mode]?.avgWaitMs ?? 0) / 1000).toFixed(1)} s en moyenne</span>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="muted">Pas de données (SSE /events/queue, TP4).</p>
        )}
      </section>

      <section className="card">
        <h2>
          Classement{' '}
          {board.status === 'open' ? (
            <StatusBadge status="open" label="direct" />
          ) : usePolling && polled ? (
            <span className="badge badge-warn">relu toutes les 10 s</span>
          ) : (
            <StatusBadge status={board.status} />
          )}
        </h2>
        {entries && entries.length > 0 ? (
          <table className="leaderboard">
            <thead>
              <tr>
                <th>#</th>
                <th>Joueur</th>
                <th className="num">Elo</th>
                <th className="num">V/D/N</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className={e.id === playerId ? 'me' : undefined}>
                  <td>{e.rank}</td>
                  <td>{e.name}</td>
                  <td className="num">{e.elo}</td>
                  <td className="num muted">
                    {e.wins}/{e.losses}/{e.draws}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">{pollError ?? (entries ? 'Aucun joueur.' : 'Chargement…')}</p>
        )}
      </section>
    </aside>
  );
}
