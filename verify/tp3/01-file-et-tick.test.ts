import { describe, it } from 'node:test';
import { check, checkEqual, show } from '../helpers/index.ts';
import { engineHarness, expectEngineError, sameSet } from '../helpers/engine.ts';

const T = { timeout: 10_000 };

describe('TP3 — Moteur : file d’attente, tick et tolérance', () => {
  it('joinQueue() met le joueur en file et émet queue:joined ; pas deux fois', T, async (t) => {
    const h = await engineHarness(t);
    checkEqual(h.engine.getPlayerState('alice'), 'idle', 'état d’un joueur inconnu du moteur');
    h.engine.joinQueue('alice', 1200, '1v1');
    checkEqual(h.engine.getPlayerState('alice'), 'queued', 'état après joinQueue');
    checkEqual(h.of('queue:joined'), [{ playerId: 'alice', mode: '1v1' }], 'événements queue:joined');
    expectEngineError(() => h.engine.joinQueue('alice', 1200, '1v1'), 'ALREADY_IN_QUEUE', 'rejoindre deux fois');
    expectEngineError(() => h.engine.joinQueue('alice', 1200, '2v2'), 'ALREADY_IN_QUEUE', 'rejoindre l’autre file en étant déjà en file', 'un joueur ne peut être que dans une seule file.');
  });

  it('leaveQueue() retire le joueur et émet queue:left (reason: left)', T, async (t) => {
    const h = await engineHarness(t);
    h.engine.joinQueue('alice', 1200, '2v2');
    h.engine.leaveQueue('alice');
    checkEqual(h.engine.getPlayerState('alice'), 'idle', 'état après leaveQueue');
    checkEqual(h.of('queue:left'), [{ playerId: 'alice', mode: '2v2', reason: 'left' }], 'événements queue:left');
    expectEngineError(() => h.engine.leaveQueue('alice'), 'NOT_IN_QUEUE', 'quitter une file sans y être');
  });

  it('tick() apparie deux joueurs proches (match:found, ready check)', T, async (t) => {
    const h = await engineHarness(t);
    h.engine.joinQueue('alice', 1200, '1v1');
    h.engine.joinQueue('bob', 1240, '1v1');
    h.engine.joinQueue('carla', 1210, '2v2'); // autre file : non concernée
    await h.engine.tick();
    const found = h.of('match:found');
    check(found.length === 1, `un seul match:found (obtenu : ${found.length})`, 'le tick parcourt chaque file et forme des matchs entre joueurs à ±tolérance.');
    const m = found[0];
    check(typeof m.matchId === 'string' && m.mode === '1v1', `match:found contient { matchId, mode: '1v1', … } (obtenu : ${show(m)})`);
    check(sameSet([...m.teamA, ...m.teamB], ['alice', 'bob']) && m.teamA.length === 1, `teamA et teamB contiennent alice et bob (obtenu : ${show(m)})`);
    const expires = typeof m.expiresAt === 'string' ? Date.parse(m.expiresAt) : m.expiresAt;
    checkEqual(expires, 10_000, 'expiresAt = maintenant + readyCheckMs (horloge simulée à 0)', 'Date.now() + readyCheckMs (10 000 par défaut).');
    checkEqual(
      h.of('queue:left').map((e) => [e.playerId, e.reason]).sort(),
      [['alice', 'matched'], ['bob', 'matched']],
      'queue:left (reason: matched) pour chaque joueur apparié',
    );
    checkEqual([h.engine.getPlayerState('alice'), h.engine.getPlayerState('carla')], ['ready_check', 'queued'], 'états d’alice et de carla');
    expectEngineError(() => h.engine.joinQueue('alice', 1200, '1v1'), 'IN_MATCH', 'rejoindre la file pendant un ready check');
  });

  it('La tolérance s’élargit avec l’attente (±50, puis +50 toutes les 5 s, plafond ±400)', T, async (t) => {
    const h = await engineHarness(t);
    h.engine.joinQueue('alice', 1200, '1v1');
    h.engine.joinQueue('bob', 1320, '1v1'); // écart 120
    await h.engine.tick();
    h.advance(5000);
    await h.engine.tick(); // tolérance 100
    check(h.of('match:found').length === 0, 'pas de match avec un écart de 120 après 5 s d’attente (tolérance ±100)', 'tolérance = min(base + step × floor(attente / stepEveryMs), max).');
    h.advance(5000);
    await h.engine.tick(); // tolérance 150
    check(h.of('match:found').length === 1, 'un match avec un écart de 120 après 10 s d’attente (tolérance ±150)', 'l’attente se mesure depuis l’entrée en file (Date.now()).');

    h.engine.joinQueue('chloe', 1000, '1v1');
    h.engine.joinQueue('dan', 1401, '1v1'); // écart 401 > plafond
    h.advance(10 * 60_000);
    await h.engine.tick();
    check(h.of('match:found').length === 1, 'jamais de match au-delà du plafond maxTolerance (écart 401, 10 min d’attente)');
  });

  it('1v1 : le joueur le plus ancien prend le candidat le plus proche (égalité → le plus ancien)', T, async (t) => {
    const h = await engineHarness(t);
    h.engine.joinQueue('pivot', 1500, '1v1');
    h.engine.joinQueue('haut', 1530, '1v1');
    h.engine.joinQueue('bas', 1470, '1v1'); // même distance que « haut », mais plus récent
    h.engine.joinQueue('loin', 1545, '1v1');
    await h.engine.tick();
    const found = h.of('match:found');
    checkEqual(found.map((m) => [...m.teamA, ...m.teamB].sort()), [['haut', 'pivot']], 'matchs formés (bas et loin sont à 75 d’écart : pas de match)', 'parcourez la file du plus ancien au plus récent ; à distance égale, le plus ancien gagne.');
  });

  it('2v2 : il faut 4 joueurs ; équipes équilibrées A = {1er, 4e}, B = {2e, 3e} par Elo', T, async (t) => {
    const h = await engineHarness(t);
    h.engine.joinQueue('p1500', 1500, '2v2');
    h.engine.joinQueue('p1450', 1450, '2v2');
    h.engine.joinQueue('p1520', 1520, '2v2');
    await h.engine.tick();
    check(h.of('match:found').length === 0, 'pas de match 2v2 avec seulement 3 joueurs');
    h.engine.joinQueue('p1480', 1480, '2v2');
    await h.engine.tick();
    const [m] = h.of('match:found');
    check(m, 'un match 2v2 avec 4 joueurs dans la tolérance');
    check(
      sameSet(m.teamA, ['p1520', 'p1450']) && sameSet(m.teamB, ['p1500', 'p1480']),
      `teamA = {p1520, p1450} et teamB = {p1500, p1480} (obtenu : A ${show(m.teamA)}, B ${show(m.teamB)})`,
      'triez les 4 joueurs par Elo décroissant [a, b, c, d] : A = {a, d}, B = {b, c}.',
    );
  });

  it('start() lance le tick périodique (tickMs) et stop() l’arrête', T, async (t) => {
    const h = await engineHarness(t, { tickMs: 1000 });
    h.engine.start();
    h.engine.joinQueue('a', 1200, '1v1');
    h.engine.joinQueue('b', 1200, '1v1');
    h.advance(999);
    await h.flush();
    check(h.of('match:found').length === 0, 'aucun match avant le premier tick (999 ms)');
    h.advance(1);
    await h.flush();
    check(h.of('match:found').length === 1, 'un match après tickMs (1000 ms)', 'setInterval(() => this.tick(), tickMs) dans start().');
    h.engine.stop();
    h.engine.joinQueue('c', 1200, '1v1');
    h.engine.joinQueue('d', 1200, '1v1');
    h.advance(5000);
    await h.flush();
    check(h.of('match:found').length === 1, 'plus aucun tick après stop()', 'clearInterval dans stop().');
  });

  it('getQueueStats() donne, par mode, le nombre de joueurs et l’attente moyenne', T, async (t) => {
    const h = await engineHarness(t);
    h.engine.joinQueue('a', 1000, '1v1');
    h.advance(4000);
    h.engine.joinQueue('b', 2000, '1v1');
    checkEqual(h.engine.getQueueStats(), { '1v1': { waiting: 2, avgWaitMs: 2000 }, '2v2': { waiting: 0, avgWaitMs: 0 } }, 'getQueueStats()', 'avgWaitMs = moyenne de (maintenant − entrée en file) ; 0 si la file est vide.');
  });
});
