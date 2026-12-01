import { describe, it } from 'node:test';
import { check, checkEqual, sleep } from '../helpers/index.ts';
import { engineHarness } from '../helpers/engine.ts';
import { startServer } from '../helpers/realtime.ts';

const T = { timeout: 15_000 };

/** Mesure la plus longue période pendant laquelle la boucle d'événements n'a pas répondu. */
function lagMonitor(): { stop(): number } {
  let last = performance.now();
  let maxGap = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
  }, 5);
  return {
    stop() {
      clearInterval(timer);
      return Math.max(maxGap, performance.now() - last);
    },
  };
}

/** Elo étalés : chacun a des voisins à moins de 50, mais il faut parcourir toute la file. */
const eloOf = (i: number): number => 1000 + ((i * 7919) % 2000);

describe('TP5 — Worker : appariement d’une grande file', () => {
  it('Au-delà de workerThreshold, le tick (10 000 joueurs) ne bloque pas la boucle d’événements', T, async (t) => {
    const h = await engineHarness(t, { workerThreshold: 500 }, false);
    for (let i = 0; i < 10_000; i++) h.engine.joinQueue(`j${i}`, eloOf(i), '1v1');
    const monitor = lagMonitor();
    await h.engine.tick();
    const gap = monitor.stop();
    const found = h.of('match:found');
    check(found.length > 1000, `le tick forme de nombreux matchs (obtenu : ${found.length})`);
    check(gap < 300, `boucle d’événements jamais bloquée plus de 300 ms pendant le tick (pire attente : ${Math.round(gap)} ms)`, 'quand la file dépasse workerThreshold, calculez l’appariement dans un worker_thread et attendez sa réponse (await).');
  });

  it('Le résultat du worker est correct : pas de doublon, écarts dans la tolérance', T, async (t) => {
    const h = await engineHarness(t, { workerThreshold: 100 }, false);
    for (let i = 0; i < 2000; i++) h.engine.joinQueue(`j${i}`, eloOf(i), '1v1');
    for (let i = 0; i < 400; i++) h.engine.joinQueue(`d${i}`, eloOf(i * 3), '2v2');
    await h.engine.tick();
    const found = h.of('match:found');
    const ids = found.flatMap((m) => [...m.teamA, ...m.teamB]);
    checkEqual(ids.length, new Set(ids).size, 'aucun joueur dans deux matchs');
    const elo = (id: string): number => (id.startsWith('j') ? eloOf(Number(id.slice(1))) : eloOf(Number(id.slice(1)) * 3));
    const ok = found.every((m) => {
      const all = [...m.teamA, ...m.teamB].map(elo);
      return m.mode === '1v1' ? Math.abs(all[0] - all[1]) <= 50 : Math.max(...all) - Math.min(...all) <= 100 && m.teamA.length === 2;
    });
    check(ok, 'chaque match respecte la tolérance (±50 à l’entrée en file)');
    check(found.some((m) => m.mode === '2v2') && found.some((m) => m.mode === '1v1'), 'les deux files sont traitées');
    checkEqual(h.engine.getQueueStats()['1v1'].waiting + found.filter((m) => m.mode === '1v1').length * 2, 2000, 'joueurs 1v1 : en file + appariés = 2000');
  });

  it('Les joueurs qui quittent la file pendant le calcul du worker ne sont pas appariés', T, async (t) => {
    const h = await engineHarness(t, { workerThreshold: 100 }, false);
    for (let i = 0; i < 3000; i++) h.engine.joinQueue(`j${i}`, eloOf(i), '1v1');
    const tick = h.engine.tick();
    // Pendant le calcul : un joueur sur trois quitte la file, un sur trois se déconnecte.
    const departed = new Set<string>();
    for (let i = 0; i < 3000; i++) {
      const id = `j${i}`;
      if (i % 3 === 2 || h.engine.getPlayerState(id) !== 'queued') continue;
      if (i % 3 === 0) h.engine.leaveQueue(id);
      else h.engine.disconnect(id);
      departed.add(id);
    }
    check(departed.size > 1900, `le calcul est asynchrone : on peut quitter la file pendant qu’il tourne (${departed.size} départs)`, 'au-delà du seuil, le calcul ne doit pas être fait de façon synchrone dans tick().');
    await tick;
    const matched = new Set(h.of('match:found').flatMap((m) => [...m.teamA, ...m.teamB]));
    checkEqual([...departed].filter((id) => matched.has(id)).length, 0, 'joueurs partis pendant le calcul et pourtant appariés', 'au retour du worker, écartez tout groupe dont un joueur n’est plus en file.');
    const lost = Array.from({ length: 3000 }, (_, i) => `j${i}`).filter((id) => !departed.has(id) && h.engine.getPlayerState(id) === 'idle');
    checkEqual(lost.length, 0, 'joueurs restés là mais « perdus » (ni en file, ni en match)', 'les partenaires d’un joueur parti restent en file pour le tick suivant.');
  });

  it('Deux ticks simultanés ne se chevauchent pas (pas de double appariement)', T, async (t) => {
    const h = await engineHarness(t, { workerThreshold: 100 }, false);
    for (let i = 0; i < 2000; i++) h.engine.joinQueue(`j${i}`, eloOf(i), '1v1');
    await Promise.all([h.engine.tick(), h.engine.tick(), h.engine.tick()]);
    const ids = h.of('match:found').flatMap((m) => [...m.teamA, ...m.teamB]);
    checkEqual(ids.length, new Set(ids).size, 'aucun joueur apparié deux fois', 'si un tick est en cours, ne lancez pas un second calcul sur la même file (renvoyez la promesse en cours).');
  });

  it('8 000 joueurs en file : l’API reste réactive pendant les ticks', T, async (t) => {
    const server = await startServer(t, { engine: { tickMs: 100, workerThreshold: 500 } });
    // Elo très espacés : personne n'est apparié, chaque tick parcourt toute la file.
    for (let i = 0; i < 8000; i++) server.app.engine.joinQueue(`bot${i}`, i * 1000, '1v1');
    await sleep(150);
    const times: number[] = [];
    const end = Date.now() + 1500;
    while (Date.now() < end) {
      const start = performance.now();
      const res = await fetch(`${server.http}/leaderboard?pageSize=1`);
      await res.arrayBuffer();
      times.push(performance.now() - start);
      await sleep(10);
    }
    times.sort((a, b) => a - b);
    const p90 = times[Math.floor(times.length * 0.9)] ?? Infinity;
    check(p90 < 150, `GET /leaderboard répond en moins de 150 ms pour 90 % des requêtes pendant les ticks (90e percentile : ${Math.round(p90)} ms)`, 'l’appariement d’une grande file doit tourner dans un worker.');
    checkEqual(server.app.engine.getQueueStats()['1v1'].waiting, 8000, 'joueurs toujours en file');
  });
});

