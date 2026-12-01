import { describe, expect, it } from 'vitest';
import { render, renderHook, screen, within } from '@testing-library/react';
import { useLiveLeaderboard } from '../src/spectator/useLiveLeaderboard.ts';
import { useQueueStats } from '../src/spectator/useQueueStats.ts';
import { LeaderboardTable } from '../src/spectator/LeaderboardTable.tsx';
import { QueueStatsPanel } from '../src/spectator/QueueStatsPanel.tsx';
import { SpectatorPage } from '../src/spectator/SpectatorPage.tsx';
import { MockEventSource } from './mock-event-source.ts';
import { API, BOARD, STATS, msg } from './helpers.ts';

const withDelta = BOARD.map((e) => ({ ...e, delta: 0 }));

function sourceOn(suffix: string): MockEventSource {
  const list = MockEventSource.openOn(suffix);
  expect(list.length, msg(
    `un EventSource ouvert vers ${API}${suffix}`,
    `dans un useEffect : new EventSource(\`\${apiUrl}${suffix}\`). URL(s) ouvertes : ${MockEventSource.instances.map((s) => s.url).join(', ') || 'aucune'}`,
  )).toBeGreaterThanOrEqual(1);
  return list[list.length - 1];
}

describe('TP4 — Dashboard spectateur : flux SSE et affichage', () => {
  it('useLiveLeaderboard se connecte à /events/leaderboard', () => {
    renderHook(() => useLiveLeaderboard(API));
    sourceOn('/events/leaderboard');
  });

  it("useLiveLeaderboard expose l'état de la connexion (connecting → open → error)", () => {
    const { result } = renderHook(() => useLiveLeaderboard(API));
    expect(result.current.status, msg("status = 'connecting' avant l'ouverture", "valeur initiale du useState")).toBe('connecting');
    const es = sourceOn('/events/leaderboard');
    es.simulateOpen();
    expect(result.current.status, msg("status = 'open' après l'ouverture du flux", 'source.onopen = () => setStatus(…)')).toBe('open');
    es.simulateError();
    expect(result.current.status, msg("status = 'error' après une erreur", 'source.onerror = () => setStatus(…)')).toBe('error');
  });

  it('useLiveLeaderboard met à jour les entrées à chaque événement « leaderboard »', () => {
    const { result } = renderHook(() => useLiveLeaderboard(API));
    const es = sourceOn('/events/leaderboard');
    es.simulateOpen();
    es.emit('leaderboard', BOARD);
    expect(result.current.entries.map((e) => e.name), msg(
      'les 3 joueurs du premier événement',
      "l'événement est NOMMÉ « leaderboard » : source.addEventListener('leaderboard', …) (onmessage ne le reçoit pas), puis JSON.parse(ev.data)",
    )).toEqual(BOARD.map((e) => e.name));
    expect(result.current.lastUpdate, msg('lastUpdate renseigné (Date) après un événement', 'setLastUpdate(new Date())')).toBeInstanceOf(Date);
    es.emit('leaderboard', BOARD.slice(0, 1));
    expect(result.current.entries.length, msg("1 seule entrée après un 2e événement d'1 joueur", "remplacez la liste, ne l'accumulez pas")).toBe(1);
  });

  it("useLiveLeaderboard ferme l'EventSource au démontage", () => {
    const { unmount } = renderHook(() => useLiveLeaderboard(API));
    const es = sourceOn('/events/leaderboard');
    unmount();
    expect(es.closed, msg(
      'source.close() appelé au démontage du composant',
      "renvoyez une fonction de nettoyage depuis le useEffect : return () => source.close(). Sans elle, chaque visite du dashboard laisse une connexion ouverte (fuite).",
    )).toBe(true);
  });

  it("useLiveLeaderboard rouvre un flux si l'URL de l'API change (et ferme l'ancien)", () => {
    const { rerender } = renderHook(({ url }) => useLiveLeaderboard(url), { initialProps: { url: API } });
    const first = sourceOn('/events/leaderboard');
    rerender({ url: 'http://autre.test' });
    expect(first.closed, msg("l'ancien flux fermé quand apiUrl change", 'apiUrl doit figurer dans le tableau de dépendances du useEffect')).toBe(true);
    expect(MockEventSource.openOn('/events/leaderboard').some((s) => s.url === 'http://autre.test/events/leaderboard'),
      msg('un nouveau flux vers http://autre.test/events/leaderboard', 'useEffect(…, [apiUrl])')).toBe(true);
  });

  it('useQueueStats se connecte à /events/queue et suit les événements « queue »', () => {
    const { result } = renderHook(() => useQueueStats(API));
    expect(result.current.stats, msg('stats = null tant que rien n’est reçu', 'valeur initiale null')).toBeNull();
    const es = sourceOn('/events/queue');
    es.simulateOpen();
    es.emit('queue', STATS);
    expect(result.current.stats, msg('les stats du dernier événement « queue »', "source.addEventListener('queue', …)")).toEqual(STATS);
    expect(result.current.status, msg("status = 'open'", 'source.onopen')).toBe('open');
  });

  it("useQueueStats ferme l'EventSource au démontage", () => {
    const { unmount } = renderHook(() => useQueueStats(API));
    const es = sourceOn('/events/queue');
    unmount();
    expect(es.closed, msg('source.close() au démontage', 'fonction de nettoyage du useEffect')).toBe(true);
  });

  it('LeaderboardTable affiche une ligne par joueur, triée par rang, avec rang, nom et Elo', () => {
    render(<LeaderboardTable entries={withDelta} />);
    const table = screen.queryByRole('table');
    expect(table, msg('un <table>', 'rendez un <table> avec <thead> et <tbody>')).not.toBeNull();
    const rows = within(table!).getAllByRole('row').slice(1); // sans l'en-tête
    expect(rows.length, msg('3 lignes de données (+ 1 ligne d’en-tête)', 'une <tr> par entrée dans <tbody>, une <tr> dans <thead>')).toBe(3);
    const names = rows.map((r) => (r.textContent ?? '').match(/alice|bob|carol/)?.[0]);
    expect(names, msg('ordre alice, bob, carol (rang croissant)', 'triez une COPIE : [...entries].sort((a, b) => a.rank - b.rank)')).toEqual(['alice', 'bob', 'carol']);
    expect(rows[0].textContent, msg('la 1re ligne contient le rang 1 et l’Elo 1310', 'une cellule <td> par colonne')).toMatch(/1[^0-9]*.*1310/);
  });

  it('LeaderboardTable affiche un message quand la liste est vide', () => {
    render(<LeaderboardTable entries={[]} />);
    expect(screen.queryByText(/aucun joueur/i), msg('le texte « Aucun joueur … »', 'cas entries.length === 0')).not.toBeNull();
  });

  it('QueueStatsPanel affiche les stats par mode (attente en secondes, 1 décimale)', () => {
    const { rerender } = render(<QueueStatsPanel stats={null} />);
    expect(screen.queryByText(/en attente des statistiques/i), msg('« En attente des statistiques… » quand stats = null', 'cas stats === null')).not.toBeNull();
    rerender(<QueueStatsPanel stats={STATS} />);
    const one = screen.queryByTestId('queue-1v1');
    const two = screen.queryByTestId('queue-2v2');
    expect(one && two, msg('deux blocs data-testid="queue-1v1" et "queue-2v2"', 'un élément par mode avec l’attribut data-testid')).toBeTruthy();
    expect(one!.textContent, msg('1v1 : 7 joueurs et « 1.5 s »', '(avgWaitMs / 1000).toFixed(1) + " s"')).toMatch(/7[\s\S]*1\.5 s/);
    expect(two!.textContent, msg('2v2 : 4 joueurs et « 12.3 s »', '(avgWaitMs / 1000).toFixed(1) + " s"')).toMatch(/4[\s\S]*12\.3 s/);
  });

  it('SpectatorPage assemble le tout et ferme ses deux flux en quittant la page', () => {
    const { unmount } = render(<SpectatorPage />);
    const board = sourceOn('/events/leaderboard');
    const queue = sourceOn('/events/queue');
    board.emit('leaderboard', BOARD);
    queue.emit('queue', STATS);
    expect(screen.queryByText('alice'), msg('le nom « alice » affiché après un événement leaderboard', 'useLiveLeaderboard(API_URL) + <LeaderboardTable entries={…} />')).not.toBeNull();
    expect(screen.queryByTestId('queue-1v1'), msg('les stats de file affichées', 'useQueueStats(API_URL) + <QueueStatsPanel stats={…} />')).not.toBeNull();
    unmount();
    expect(board.closed && queue.closed, msg('les deux EventSource fermés en quittant le dashboard', 'chaque hook ferme son flux dans le nettoyage de son useEffect')).toBe(true);
  });
});
