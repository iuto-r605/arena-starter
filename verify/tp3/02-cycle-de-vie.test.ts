import { describe, it } from 'node:test';
import { check, checkEqual, show } from '../helpers/index.ts';
import { engineHarness, expectEngineError, sameSet } from '../helpers/engine.ts';
import type { EngineHarness } from '../helpers/engine.ts';

const T = { timeout: 10_000 };

/** Met alice (1200) et bob (1210) en file et forme leur match. */
async function matched(h: EngineHarness): Promise<string> {
  h.engine.joinQueue('alice', 1200, '1v1');
  h.engine.joinQueue('bob', 1210, '1v1');
  await h.engine.tick();
  const [m] = h.of('match:found');
  check(m?.matchId, 'un match:found après le tick (prérequis de ce point)', 'faites d’abord passer les points « file d’attente et tick ».');
  return m.matchId;
}

/** Démarre le match : tout le monde accepte. */
async function started(h: EngineHarness): Promise<{ matchId: string; a: string; b: string }> {
  const matchId = await matched(h);
  const [m] = h.of('match:found');
  h.engine.accept(matchId, 'alice');
  h.engine.accept(matchId, 'bob');
  return { matchId, a: m.teamA[0], b: m.teamB[0] };
}

describe('TP3 — Moteur : ready check, résultats et déconnexions', () => {
  it('Quand tous acceptent : match:started et état in_match', T, async (t) => {
    const h = await engineHarness(t);
    const matchId = await matched(h);
    h.engine.accept(matchId, 'alice');
    h.engine.accept(matchId, 'alice'); // double acceptation : sans effet
    check(h.of('match:started').length === 0, 'pas de match:started tant que tous n’ont pas accepté');
    h.engine.accept(matchId, 'bob');
    checkEqual(h.of('match:started'), [{ matchId }], 'événements match:started');
    checkEqual([h.engine.getPlayerState('alice'), h.engine.getPlayerState('bob')], ['in_match', 'in_match'], 'états après le démarrage');
    expectEngineError(() => h.engine.accept('match-inconnu', 'alice'), 'MATCH_NOT_FOUND', 'accepter un match inexistant');
    expectEngineError(() => h.engine.accept(matchId, 'mallory'), 'NOT_PARTICIPANT', 'accepter le match d’un autre');
    h.advance(20_000);
    check(h.of('match:cancelled').length === 0, 'le timer du ready check est annulé une fois le match démarré', 'clearTimeout quand tout le monde a accepté.');
  });

  it('Un refus annule immédiatement : le fautif est pénalisé, l’autre retourne en file', T, async (t) => {
    const h = await engineHarness(t, { declinePenaltyMs: 30_000 });
    const matchId = await matched(h);
    h.engine.accept(matchId, 'alice');
    h.engine.decline(matchId, 'bob');
    checkEqual(h.of('match:cancelled'), [{ matchId, declined: ['bob'], timedOut: [], requeued: ['alice'] }], 'match:cancelled');
    checkEqual([h.engine.getPlayerState('alice'), h.engine.getPlayerState('bob')], ['queued', 'penalized'], 'états après le refus');
    expectEngineError(() => h.engine.joinQueue('bob', 1210, '1v1'), 'PENALIZED', 'rejoindre la file pendant la pénalité');
    h.advance(29_999);
    checkEqual(h.engine.getPlayerState('bob'), 'penalized', 'état de bob juste avant la fin de la pénalité');
    h.advance(1);
    checkEqual(h.engine.getPlayerState('bob'), 'idle', 'état de bob à la fin de la pénalité (declinePenaltyMs)');
    h.engine.joinQueue('bob', 1210, '1v1');
  });

  it('Les joueurs remis en file gardent leur date d’entrée (donc la tête de file)', T, async (t) => {
    const h = await engineHarness(t);
    const matchId = await matched(h); // alice (1200) et bob (1210) entrés à t = 0
    h.advance(1000);
    h.engine.joinQueue('carl', 1240, '1v1');
    h.engine.joinQueue('dora', 1230, '1v1');
    h.advance(1000);
    h.engine.decline(matchId, 'bob'); // alice revient en file, entrée à t = 0
    checkEqual(h.engine.getQueueStats()['1v1'], { waiting: 3, avgWaitMs: Math.round((2000 + 1000 + 1000) / 3) }, 'statistiques de la file : l’attente d’alice compte depuis t = 0');
    await h.engine.tick();
    const found = h.of('match:found');
    const last = found[found.length - 1];
    check(
      found.length === 2 && sameSet([...last.teamA, ...last.teamB], ['alice', 'dora']),
      `alice, redevenue la plus ancienne, est servie la première et prend dora (la plus proche) (obtenu : ${show(last)})`,
      'réinsérez le joueur avec son ancienne date d’entrée, à sa place dans l’ordre de la file.',
    );
  });

  it('Sans réponse dans les temps : annulation (timedOut), pénalité, les autres retournent en file', T, async (t) => {
    const h = await engineHarness(t, { readyCheckMs: 10_000 });
    const matchId = await matched(h);
    h.engine.accept(matchId, 'bob');
    h.advance(9_999);
    check(h.of('match:cancelled').length === 0, 'pas d’annulation avant readyCheckMs');
    h.advance(1);
    checkEqual(h.of('match:cancelled'), [{ matchId, declined: [], timedOut: ['alice'], requeued: ['bob'] }], 'match:cancelled à l’expiration', 'un setTimeout(readyCheckMs) par match.');
    checkEqual([h.engine.getPlayerState('alice'), h.engine.getPlayerState('bob')], ['penalized', 'queued'], 'états après l’expiration');
    expectEngineError(() => h.engine.accept(matchId, 'alice'), 'MATCH_NOT_FOUND', 'accepter un match annulé');
  });

  it('Résultats concordants → match:finished avec scoreA ; tout le monde redevient idle', T, async (t) => {
    const h = await engineHarness(t);
    const { matchId, a, b } = await started(h);
    h.engine.report(matchId, b, 'loss');
    check(h.of('match:finished').length === 0, 'pas de match:finished tant que tous n’ont pas déclaré');
    expectEngineError(() => h.engine.report(matchId, b, 'win'), 'ALREADY_REPORTED', 'déclarer deux fois');
    h.engine.report(matchId, a, 'win');
    const [f] = h.of('match:finished');
    checkEqual(f, { matchId, mode: '1v1', teamA: [a], teamB: [b], scoreA: 1 }, 'match:finished');
    checkEqual([h.engine.getPlayerState(a), h.engine.getPlayerState(b)], ['idle', 'idle'], 'états après le match');
    expectEngineError(() => h.engine.report(matchId, a, 'win'), 'MATCH_NOT_FOUND', 'déclarer sur un match terminé');
  });

  it('Nul concordant → scoreA 0.5 ; déclarations incohérentes → match:disputed', T, async (t) => {
    const h = await engineHarness(t);
    const first = await started(h);
    h.engine.report(first.matchId, first.a, 'draw');
    h.engine.report(first.matchId, first.b, 'draw');
    checkEqual(h.of('match:finished')[0]?.scoreA, 0.5, 'scoreA d’un nul déclaré par les deux joueurs');

    h.engine.joinQueue('alice', 1200, '1v1');
    h.engine.joinQueue('bob', 1210, '1v1');
    await h.engine.tick();
    const m2 = h.of('match:found')[1];
    h.engine.accept(m2.matchId, 'alice');
    h.engine.accept(m2.matchId, 'bob');
    h.engine.report(m2.matchId, 'alice', 'win');
    h.engine.report(m2.matchId, 'bob', 'win');
    checkEqual(h.of('match:disputed'), [{ matchId: m2.matchId, mode: '1v1', teamA: m2.teamA, teamB: m2.teamB }], 'match:disputed quand les deux se déclarent vainqueurs');
    checkEqual(h.engine.getPlayerState('alice'), 'idle', 'état après un match contesté');
  });

  it('Déclarations incomplètes après reportTimeoutMs → match:disputed', T, async (t) => {
    const h = await engineHarness(t, { reportTimeoutMs: 60_000 });
    const { matchId, a, b } = await started(h);
    h.engine.accept(matchId, a); // accepter un match déjà démarré : sans effet, sans erreur
    h.engine.decline(matchId, b); // idem pour un refus
    check(h.of('match:cancelled').length === 0, 'accept / decline sur un match démarré sont sans effet');
    h.engine.report(matchId, a, 'win');
    h.advance(59_999);
    check(h.of('match:disputed').length === 0, 'pas de contestation avant reportTimeoutMs');
    h.advance(1);
    checkEqual(h.of('match:disputed'), [{ matchId, mode: '1v1', teamA: [a], teamB: [b] }], 'match:disputed à l’expiration du délai de déclaration', 'un setTimeout(reportTimeoutMs) démarré à match:started, annulé quand tout le monde a déclaré.');
    checkEqual([h.engine.getPlayerState(a), h.engine.getPlayerState(b)], ['idle', 'idle'], 'états après la contestation');
    expectEngineError(() => h.engine.report(matchId, b, 'loss'), 'MATCH_NOT_FOUND', 'déclarer après la contestation');
  });

  it('Déclarer avant le début du match (ou sans y participer) est refusé', T, async (t) => {
    const h = await engineHarness(t);
    const matchId = await matched(h);
    expectEngineError(() => h.engine.report(matchId, 'alice', 'win'), 'MATCH_NOT_STARTED', 'déclarer pendant le ready check');
    expectEngineError(() => h.engine.report(matchId, 'mallory', 'win'), 'NOT_PARTICIPANT', 'déclarer sur le match d’un autre');
    expectEngineError(() => h.engine.decline(matchId, 'mallory'), 'NOT_PARTICIPANT', 'refuser le match d’un autre');
    expectEngineError(() => h.engine.report('inconnu', 'alice', 'win'), 'MATCH_NOT_FOUND', 'déclarer sur un match inexistant');
  });

  it('2v2 : il faut les 4 déclarations, cohérentes entre équipes', T, async (t) => {
    const h = await engineHarness(t);
    for (const [id, elo] of [['a', 1500], ['b', 1510], ['c', 1490], ['d', 1505]] as const) h.engine.joinQueue(id, elo, '2v2');
    await h.engine.tick();
    const [m] = h.of('match:found');
    check(m, 'un match 2v2 formé (prérequis)');
    for (const id of [...m.teamA, ...m.teamB]) h.engine.accept(m.matchId, id);
    h.engine.report(m.matchId, m.teamA[0], 'loss');
    h.engine.report(m.matchId, m.teamB[0], 'win');
    h.engine.report(m.matchId, m.teamB[1], 'win');
    check(h.of('match:finished').length === 0, 'pas de résultat avant la 4e déclaration');
    h.engine.report(m.matchId, m.teamA[1], 'loss');
    checkEqual(h.of('match:finished')[0]?.scoreA, 0, 'scoreA quand l’équipe B gagne (déclarations cohérentes)', 'chaque déclaration se traduit en score de l’équipe A selon l’équipe du déclarant.');
  });

  it('disconnect() : retiré de la file, ou compté comme un refus pendant le ready check', T, async (t) => {
    const h = await engineHarness(t);
    h.engine.joinQueue('zoe', 1800, '2v2');
    h.engine.disconnect('zoe');
    checkEqual(h.of('queue:left'), [{ playerId: 'zoe', mode: '2v2', reason: 'disconnected' }], 'queue:left après une déconnexion en file');
    const matchId = await matched(h);
    h.engine.disconnect('alice');
    checkEqual(h.of('match:cancelled'), [{ matchId, declined: ['alice'], timedOut: [], requeued: ['bob'] }], 'match:cancelled après une déconnexion pendant le ready check');
    checkEqual(h.engine.getPlayerState('alice'), 'penalized', 'état du joueur déconnecté pendant le ready check');
    h.engine.disconnect('inconnu'); // ne doit pas lever d'erreur
  });

  it('Un joueur qui quitte la file pendant un tick n’est jamais apparié', T, async (t) => {
    const h = await engineHarness(t);
    h.engine.joinQueue('alice', 1200, '1v1');
    h.engine.joinQueue('bob', 1200, '1v1');
    const tick = h.engine.tick();
    let left = true;
    try {
      h.engine.leaveQueue('alice');
    } catch {
      left = false; // déjà apparié par un tick synchrone : cohérent aussi
    }
    await tick;
    const involved = h.of('match:found').some((m) => [...m.teamA, ...m.teamB].includes('alice'));
    check(left !== involved, `alice est soit sortie de la file, soit dans un match, jamais les deux (sortie : ${left}, appariée : ${involved})`, 'après un calcul asynchrone, vérifiez que chaque joueur est toujours en file avant de créer le match.');
    if (left) checkEqual(h.engine.getPlayerState('bob'), 'queued', 'bob reste en file si son partenaire est parti');
  });
});
