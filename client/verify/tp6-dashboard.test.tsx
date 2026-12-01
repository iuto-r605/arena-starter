import { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { render, renderHook, screen } from '@testing-library/react';
import { useLiveLeaderboard } from '../src/spectator/useLiveLeaderboard.ts';
import { useQueueStats } from '../src/spectator/useQueueStats.ts';
import { LeaderboardTable } from '../src/spectator/LeaderboardTable.tsx';
import { QueueStatsPanel } from '../src/spectator/QueueStatsPanel.tsx';
import { MockEventSource } from './mock-event-source.ts';
import { API, BOARD, STATS, msg } from './helpers.ts';

function lastOn(suffix: string): MockEventSource {
  const list = MockEventSource.openOn(suffix);
  expect(list.length, msg(`un EventSource ouvert vers ${suffix}`, 'terminez d’abord la partie TP4')).toBeGreaterThanOrEqual(1);
  return list[list.length - 1];
}

describe('TP6 — Dashboard spectateur : variations d’Elo et robustesse', () => {
  it('useLiveLeaderboard calcule la variation d’Elo (delta) entre deux événements', () => {
    const { result } = renderHook(() => useLiveLeaderboard(API));
    const es = lastOn('/events/leaderboard');
    es.emit('leaderboard', BOARD);
    expect(result.current.entries.map((e) => e.delta), msg('delta = 0 pour tous au premier événement', 'aucun Elo précédent connu → 0')).toEqual([0, 0, 0]);

    const next = [
      { rank: 1, id: 'a', name: 'alice', elo: 1322, wins: 6, losses: 0, draws: 1 },
      { rank: 2, id: 'b', name: 'bob', elo: 1242, wins: 3, losses: 2, draws: 0 },
      { rank: 3, id: 'd', name: 'dave', elo: 1200, wins: 0, losses: 0, draws: 0 },
    ];
    es.emit('leaderboard', next);
    const delta = Object.fromEntries(result.current.entries.map((e) => [e.name, e.delta]));
    expect(delta, msg(
      'alice +12, bob −8, dave 0 (nouveau venu)',
      'mémorisez les Elo du dernier événement (Map id → elo) dans un useRef, et comparez à l’arrivée du suivant',
    )).toEqual({ alice: 12, bob: -8, dave: 0 });

    es.emit('leaderboard', next);
    expect(result.current.entries.every((e) => e.delta === 0), msg('delta = 0 si l’Elo n’a pas bougé depuis l’événement précédent', 'comparez au DERNIER événement, pas au premier')).toBe(true);
  });

  it('LeaderboardTable met en évidence les variations (+12 / −8)', () => {
    render(
      <LeaderboardTable
        entries={[
          { rank: 1, id: 'a', name: 'alice', elo: 1322, wins: 6, losses: 0, draws: 1, delta: 12 },
          { rank: 2, id: 'b', name: 'bob', elo: 1242, wins: 3, losses: 2, draws: 0, delta: -8 },
          { rank: 3, id: 'c', name: 'carol', elo: 1190, wins: 1, losses: 4, draws: 0, delta: 0 },
        ]}
      />,
    );
    const up = screen.queryByText('+12');
    const down = screen.queryByText('−8');
    expect(up, msg('le texte « +12 » sur la ligne d’alice', 'réutilisez <EloDelta delta={…} /> (src/components/EloDelta.tsx)')).not.toBeNull();
    expect(down, msg('le texte « −8 » (signe moins typographique) sur la ligne de bob', '<EloDelta delta={-8} />')).not.toBeNull();
    expect(up!.className, msg('une classe CSS « delta-up » sur la hausse', 'EloDelta la pose pour vous')).toMatch(/delta-up/);
    expect(down!.className, msg('une classe CSS « delta-down » sur la baisse', 'EloDelta la pose pour vous')).toMatch(/delta-down/);
    expect(screen.queryByText('±0'), msg('rien d’affiché quand delta = 0', 'n’affichez EloDelta que si delta !== 0')).toBeNull();
  });

  it('QueueStatsPanel affiche le total des joueurs en file (état dérivé)', () => {
    render(<QueueStatsPanel stats={STATS} />);
    const total = screen.queryByTestId('queue-total');
    expect(total, msg('un bloc data-testid="queue-total"', 'total = somme des waiting des deux modes, calculé (useMemo), pas stocké dans un useState')).not.toBeNull();
    expect(total!.textContent, msg('le total 11 (7 + 4)', 'stats["1v1"].waiting + stats["2v2"].waiting')).toMatch(/11/);
  });

  it('En StrictMode (double montage en dev), aucun EventSource ne reste ouvert après le démontage', () => {
    const { unmount } = renderHook(
      () => {
        useLiveLeaderboard(API);
        useQueueStats(API);
      },
      { wrapper: StrictMode },
    );
    const opened = MockEventSource.instances.length;
    expect(MockEventSource.openOn('/events/leaderboard').length, msg(
      '1 seul flux leaderboard ouvert malgré le double montage de StrictMode',
      'StrictMode monte, démonte puis remonte : sans nettoyage, le 1er flux reste ouvert',
    )).toBe(1);
    unmount();
    expect(MockEventSource.instances.filter((s) => !s.closed).length, msg(
      `les ${opened} EventSource créés sont tous fermés`,
      'return () => source.close() dans chaque useEffect',
    )).toBe(0);
  });
});
