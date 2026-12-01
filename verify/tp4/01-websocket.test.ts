import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { call, check, checkEqual, createPlayer, show, waitFor } from '../helpers/index.ts';
import type { PlayerLike } from '../helpers/index.ts';
import { connectPlayer, connectWs, startServer } from '../helpers/realtime.ts';
import type { Server, WsClient } from '../helpers/realtime.ts';

const T = { timeout: 15_000 };
const FAST = { tickMs: 50, readyCheckMs: 2000, declinePenaltyMs: 30_000 };
const WAIT = 3000;

interface Duel {
  server: Server;
  a: PlayerLike;
  b: PlayerLike;
  wa: WsClient;
  wb: WsClient;
  matchId: string;
}

/** Deux joueurs connectés, en file 1v1, jusqu'au « match trouvé ». */
async function duel(t: TestContext, engine: Record<string, number> = FAST): Promise<Duel> {
  const server = await startServer(t, { engine });
  const a = await createPlayer(server.app);
  const b = await createPlayer(server.app);
  const wa = await connectPlayer(t, server, `playerId=${a.id}`);
  const wb = await connectPlayer(t, server, `playerId=${b.id}`);
  wa.send({ type: 'queue:join', mode: '1v1' });
  wb.send({ type: 'queue:join', mode: '1v1' });
  const fa = await wa.next('match:found', WAIT, 'les deux joueurs en file 1v1 reçoivent match:found', 'branchez l’événement match:found du moteur sur les connexions des participants.');
  await wb.next('match:found', WAIT, 'le second joueur reçoit aussi match:found');
  return { server, a, b, wa, wb, matchId: fa.matchId };
}

describe('TP4 — Temps réel : WebSocket', () => {
  it('buildApp crée le moteur (app.engine) ; /ws?playerId= envoie welcome ; joueur inconnu → 4404', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const engine = (server.app as any).engine;
    check(engine && typeof engine.joinQueue === 'function', 'app.engine est le MatchmakingEngine de l’application', 'app.decorate(\'engine\', engine) dans buildApp ; démarrez-le (start) quand l’app est prête.');
    const player = await createPlayer(server.app);
    const ws = await connectPlayer(t, server, `playerId=${player.id}`);
    checkEqual(ws.messages[0]?.player, player, 'welcome.player = le profil du joueur');
    const unknown = await connectWs(t, `${server.ws}/ws?playerId=fantome`);
    const close = await unknown.waitClose(WAIT);
    checkEqual(close?.code, 4404, 'code de fermeture pour un joueur inconnu', 'socket.close(4404, raison).');
  });

  it('queue:join / queue:leave ; messages invalides → error VALIDATION ; erreurs du moteur relayées', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const p = await createPlayer(server.app);
    const ws = await connectPlayer(t, server, `playerId=${p.id}`);
    ws.send({ type: 'queue:join', mode: '2v2' });
    checkEqual((await ws.next('queue:joined', WAIT, 'réponse à queue:join')).mode, '2v2', 'queue:joined.mode');
    checkEqual(server.app.engine.getPlayerState(p.id), 'queued', 'état du joueur dans le moteur');
    ws.send({ type: 'queue:join', mode: '2v2' });
    checkEqual((await ws.next('error', WAIT, 'deuxième queue:join → message error')).code, 'ALREADY_IN_QUEUE', 'code de l’erreur', 'interceptez les EngineError et renvoyez { type: \'error\', code, message }.');
    ws.send({ type: 'queue:leave' });
    checkEqual((await ws.next('queue:left', WAIT, 'réponse à queue:leave')).reason, 'left', 'queue:left.reason');
    for (const bad of ['pas du json', { type: 'inconnu' }, { type: 'queue:join', mode: '5v5' }, { type: 'match:report', matchId: 'x', result: 'perdu' }]) {
      ws.send(bad);
      const err = await ws.next('error', WAIT, `message invalide ${show(bad)} → error`);
      checkEqual(err.code, 'VALIDATION', `code d’erreur pour ${show(bad)}`, 'validez chaque message reçu (schéma TypeBox, JSON.parse dans un try).');
    }
    ws.send({ type: 'match:accept', matchId: 'inexistant' });
    checkEqual((await ws.next('error', WAIT, 'match:accept sur un match inexistant → error')).code, 'MATCH_NOT_FOUND', 'code d’erreur');
    check(ws.closeEvent === null, 'la connexion reste ouverte après des messages invalides');
  });

  it('match:found contient les équipes (PlayerSummary), yourTeam et expiresAt', T, async (t) => {
    const { a, b, wa, wb } = await duel(t);
    const fa = wa.messages.find((m) => m.type === 'match:found');
    const fb = wb.messages.find((m) => m.type === 'match:found');
    const leftIndex = wa.messages.findIndex((m) => m.type === 'queue:left' && m.reason === 'matched');
    check(
      leftIndex !== -1 && leftIndex < wa.messages.indexOf(fa),
      `queue:left { reason: 'matched' } est envoyé juste avant match:found (messages reçus : ${wa.messages.map((m) => m.type).join(', ')})`,
      'relayez l’événement queue:left du moteur ; gardez l’ordre des événements.',
    );
    const all = [...fa.teamA, ...fa.teamB];
    check(
      all.length === 2 && all.every((s: any) => typeof s.id === 'string' && typeof s.name === 'string' && typeof s.elo === 'number'),
      `teamA / teamB sont des PlayerSummary { id, name, elo } (obtenu : ${show(fa.teamA)})`,
    );
    checkEqual(all.map((s: any) => s.id).sort(), [a.id, b.id].sort(), 'ids des participants');
    const teamOf = (m: any, id: string): string => (m.teamA.some((s: any) => s.id === id) ? 'A' : 'B');
    checkEqual([fa.yourTeam, fb.yourTeam], [teamOf(fa, a.id), teamOf(fb, b.id)], 'yourTeam de chaque joueur');
    check(fa.matchId === fb.matchId && fa.mode === '1v1', 'même matchId et mode 1v1 pour les deux');
    const expires = Date.parse(fa.expiresAt);
    check(typeof fa.expiresAt === 'string' && expires > Date.now() && expires <= Date.now() + 2500, `expiresAt est une date ISO dans le futur (≈ maintenant + readyCheckMs) (obtenu : ${show(fa.expiresAt)})`);
  });

  it('Acceptation puis résultats concordants : match:finished, Elo et historique en base', T, async (t) => {
    const { server, a, b, wa, wb, matchId } = await duel(t);
    wa.send({ type: 'match:accept', matchId });
    wb.send({ type: 'match:accept', matchId });
    await wa.next('match:started', WAIT, 'match:started après les deux acceptations');
    await wb.next('match:started', WAIT, 'match:started pour le second joueur');
    wa.send({ type: 'match:report', matchId, result: 'win' });
    wb.send({ type: 'match:report', matchId, result: 'loss' });
    const ra = await wa.next('match:finished', WAIT, 'match:finished après des déclarations concordantes');
    const rb = await wb.next('match:finished', WAIT, 'match:finished pour le perdant');
    checkEqual([ra.matchId, ra.result, ra.eloBefore, ra.eloAfter], [matchId, 'win', 1200, 1216], 'match:finished du gagnant [matchId, result, eloBefore, eloAfter]');
    checkEqual([rb.result, rb.eloAfter], ['loss', 1184], 'match:finished du perdant [result, eloAfter]');
    const pa = await call(server.app, 'GET', `/players/${a.id}`);
    checkEqual([pa.body.elo, pa.body.wins], [1216, 1], 'profil du gagnant en base', 'à match:finished, enregistrez le match (transaction du TP2).');
    const list = await call(server.app, 'GET', `/players/${b.id}/matches`);
    checkEqual(list.body.map((m: any) => [m.id, m.status]), [[matchId, 'finished']], 'historique du perdant : même id que le match du moteur');
  });

  it('Résultats contradictoires : match:disputed, Elo inchangé, disputes incrémenté', T, async (t) => {
    const { server, a, wa, wb, matchId } = await duel(t);
    wa.send({ type: 'match:accept', matchId });
    wb.send({ type: 'match:accept', matchId });
    await wa.next('match:started', WAIT, 'match:started');
    wa.send({ type: 'match:report', matchId, result: 'win' });
    wb.send({ type: 'match:report', matchId, result: 'win' });
    checkEqual((await wa.next('match:disputed', WAIT, 'match:disputed quand les deux se déclarent vainqueurs')).matchId, matchId, 'matchId');
    await wb.next('match:disputed', WAIT, 'match:disputed pour l’autre joueur');
    await waitFor(async () => (await call(server.app, 'GET', `/players/${a.id}`)).body.disputes === 1, WAIT, 'disputes = 1 pour chaque participant', 'enregistrez un match « disputed » sans changement d’Elo et incrémentez disputes.');
    const pa = (await call(server.app, 'GET', `/players/${a.id}`)).body;
    checkEqual([pa.elo, pa.wins, pa.losses], [1200, 0, 0], 'Elo et compteurs inchangés');
    const m = (await call(server.app, 'GET', `/players/${a.id}/matches`)).body[0];
    checkEqual([m?.id, m?.status, m?.scoreA], [matchId, 'disputed', null], 'match contesté en base [id, status, scoreA]');
  });

  it('Refus : match:cancelled (declined), pénalité annoncée, l’autre est remis en file', T, async (t) => {
    const { server, a, b, wa, wb, matchId } = await duel(t);
    wa.send({ type: 'match:accept', matchId });
    wb.send({ type: 'match:decline', matchId });
    const ca = await wa.next('match:cancelled', WAIT, 'match:cancelled pour le joueur qui avait accepté');
    const cb = await wb.next('match:cancelled', WAIT, 'match:cancelled pour le joueur qui a refusé');
    checkEqual([ca.matchId, ca.reason, ca.requeued], [matchId, 'declined', true], 'message du joueur non fautif [matchId, reason, requeued]');
    checkEqual([cb.reason, cb.requeued], ['declined', false], 'message du joueur fautif [reason, requeued]');
    const until = Date.parse(cb.penaltyUntil);
    check(until > Date.now() + 25_000 && until < Date.now() + 35_000, `penaltyUntil (date ISO) ≈ maintenant + declinePenaltyMs (obtenu : ${show(cb.penaltyUntil)})`);
    checkEqual([server.app.engine.getPlayerState(a.id), server.app.engine.getPlayerState(b.id)], ['queued', 'penalized'], 'états dans le moteur');
    wb.send({ type: 'queue:join', mode: '1v1' });
    checkEqual((await wb.next('error', WAIT, 'queue:join pendant la pénalité → error')).code, 'PENALIZED', 'code de l’erreur');
  });

  it('Sans réponse : match:cancelled (reason: timeout)', T, async (t) => {
    const { wa, wb, matchId } = await duel(t, { ...FAST, readyCheckMs: 400 });
    wa.send({ type: 'match:accept', matchId });
    const ca = await wa.next('match:cancelled', WAIT, 'match:cancelled à l’expiration du ready check');
    const cb = await wb.next('match:cancelled', WAIT, 'match:cancelled pour le joueur qui n’a pas répondu');
    checkEqual([ca.reason, ca.requeued, cb.reason, cb.requeued], ['timeout', true, 'timeout', false], '[reason, requeued] des deux joueurs');
  });

  it('Déconnexion : retiré de la file ; pendant le ready check, compte comme un refus', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const solo = await createPlayer(server.app);
    const ws = await connectPlayer(t, server, `playerId=${solo.id}`);
    ws.send({ type: 'queue:join', mode: '2v2' });
    await ws.next('queue:joined', WAIT, 'queue:joined');
    ws.close();
    await waitFor(() => server.app.engine.getPlayerState(solo.id) === 'idle', WAIT, 'un joueur déconnecté est retiré de la file', 'à la fermeture de la socket : engine.disconnect(playerId).');

    const { app } = server;
    const a = await createPlayer(app);
    const b = await createPlayer(app);
    const wa = await connectPlayer(t, server, `playerId=${a.id}`);
    const wb = await connectPlayer(t, server, `playerId=${b.id}`);
    wa.send({ type: 'queue:join', mode: '1v1' });
    wb.send({ type: 'queue:join', mode: '1v1' });
    await wa.next('match:found', WAIT, 'match:found');
    wb.close();
    const ca = await wa.next('match:cancelled', WAIT, 'match:cancelled quand l’adversaire se déconnecte pendant le ready check');
    checkEqual([ca.reason, ca.requeued], ['declined', true], '[reason, requeued]');
    checkEqual(app.engine.getPlayerState(b.id), 'penalized', 'état du joueur déconnecté');
  });

  it('Une seule connexion par joueur : la nouvelle remplace l’ancienne (code 4000) sans le sortir de la file', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const a = await createPlayer(server.app);
    const b = await createPlayer(server.app);
    const first = await connectPlayer(t, server, `playerId=${a.id}`);
    first.send({ type: 'queue:join', mode: '1v1' });
    await first.next('queue:joined', WAIT, 'queue:joined');
    const second = await connectPlayer(t, server, `playerId=${a.id}`);
    checkEqual((await first.waitClose(WAIT))?.code, 4000, 'code de fermeture de l’ancienne connexion', 'gardez une Map playerId → socket ; fermez l’ancienne avec le code 4000.');
    await new Promise((r) => setTimeout(r, 150));
    checkEqual(server.app.engine.getPlayerState(a.id), 'queued', 'le joueur est toujours en file', 'la fermeture d’une connexion remplacée ne doit PAS appeler engine.disconnect().');
    const wb = await connectPlayer(t, server, `playerId=${b.id}`);
    wb.send({ type: 'queue:join', mode: '1v1' });
    await second.next('match:found', WAIT, 'les messages suivants arrivent sur la nouvelle connexion');
  });
});
