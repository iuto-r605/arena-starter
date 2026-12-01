import { describe, it } from 'node:test';
import { call, check, checkEqual, createPlayer, show, sleep, waitFor } from '../helpers/index.ts';
import { activeTimers, openSseClient, startServer } from '../helpers/realtime.ts';

const T = { timeout: 15_000 };
const FAST = { tickMs: 50, readyCheckMs: 2000 };

describe('TP4 — Temps réel : flux SSE', () => {
  it('GET /events/leaderboard : text/event-stream, classement à la connexion puis après chaque match', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const a = await createPlayer(server.app);
    const b = await createPlayer(server.app);
    const sse = await openSseClient(t, `${server.http}/events/leaderboard`);
    check(sse.header('content-type')?.startsWith('text/event-stream'), `Content-Type: text/event-stream (obtenu : ${sse.header('content-type')})`, 'utilisez le helper SSE du TD4.');
    checkEqual(sse.header('access-control-allow-origin'), 'http://localhost:8080', 'en-tête CORS sur le flux SSE', 'si vous écrivez les en-têtes sur reply.raw, reprenez ceux déjà posés (reply.getHeaders()).');
    const first = await sse.next('leaderboard', 3000, 'un événement « leaderboard » dès la connexion');
    check(Array.isArray(first) && first.length === 2, `données = tableau de LeaderboardEntry (obtenu : ${show(first)})`);
    await call(server.app, 'POST', '/matches', { mode: '1v1', teamA: [b.id], teamB: [a.id], scoreA: 1 });
    const second = await sse.next('leaderboard', 3000, 'un nouvel événement « leaderboard » après un match', 'écoutez l’événement match:recorded du bus (app.bus).');
    checkEqual(second.map((e: any) => [e.rank, e.name, e.elo]), [[1, b.name, 1216], [2, a.name, 1184]], 'classement mis à jour');
  });

  it('Le classement SSE est limité au top 20', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    for (let i = 0; i < 25; i++) await createPlayer(server.app);
    const sse = await openSseClient(t, `${server.http}/events/leaderboard`);
    checkEqual((await sse.next('leaderboard', 3000, 'événement leaderboard')).length, 20, 'nombre d’entrées envoyées');
  });

  it('Les listeners du bus sont retirés quand un client SSE se déconnecte', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const bus = (server.app as any).bus;
    check(bus && typeof bus.listenerCount === 'function', 'app.bus est un EventEmitter (bus d’événements de l’application)', 'app.decorate(\'bus\', bus) ; émettez match:recorded après chaque match enregistré.');
    const baseline = bus.listenerCount('match:recorded');
    const clients = [];
    for (let i = 0; i < 3; i++) {
      const c = await openSseClient(t, `${server.http}/events/leaderboard`);
      await c.next('leaderboard', 3000, 'événement leaderboard initial');
      clients.push(c);
    }
    check(bus.listenerCount('match:recorded') >= baseline + 3, `un listener match:recorded par client connecté (obtenu : ${bus.listenerCount('match:recorded') - baseline})`);
    for (const c of clients) c.close();
    await waitFor(() => bus.listenerCount('match:recorded') === baseline, 3000, `après déconnexion, plus aucun listener de ces clients (reste : ${bus.listenerCount('match:recorded') - baseline})`, 'retirez le listener (bus.off) quand la connexion se ferme (onClose du helper SSE).');
  });

  it('GET /events/queue : statistiques de file à la connexion puis chaque seconde', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const sse = await openSseClient(t, `${server.http}/events/queue`);
    const first = await sse.next('queue', 3000, 'un événement « queue » dès la connexion');
    checkEqual(first, { '1v1': { waiting: 0, avgWaitMs: 0 }, '2v2': { waiting: 0, avgWaitMs: 0 } }, 'données = engine.getQueueStats()');
    server.app.engine.joinQueue('fantome', 1500, '2v2');
    const next = await sse.next('queue', 2500, 'un nouvel événement « queue » dans la seconde', 'setInterval de 1 s par client (nettoyé à la déconnexion).', (d) => d?.['2v2']?.waiting === 1);
    check(next['2v2'].waiting === 1, 'le joueur en file 2v2 est compté');
  });

  it('Les timers des flux SSE sont nettoyés à la déconnexion', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    await sleep(100);
    const baseline = activeTimers();
    const clients = [];
    for (let i = 0; i < 4; i++) {
      const c = await openSseClient(t, `${server.http}/events/queue`);
      await c.next('queue', 3000, 'événement queue initial');
      clients.push(c);
    }
    for (const c of clients) c.close();
    await waitFor(() => activeTimers() <= baseline, 3000, `après déconnexion des clients, pas plus de timers qu’avant leur connexion (avant : ${baseline}, maintenant : ${activeTimers()})`, 'clearInterval sur la fermeture de la connexion (heartbeat ET envoi des stats).');
  });
});
