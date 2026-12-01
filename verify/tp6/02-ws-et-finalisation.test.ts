import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { call, check, checkEqual, createPlayer, ROOT, show, uniqueName } from '../helpers/index.ts';
import { connectPlayer, connectWs, openSseClient, startServer } from '../helpers/realtime.ts';
import type { Server } from '../helpers/realtime.ts';

const T = { timeout: 15_000 };
const SECRET = 'un-secret-de-test-suffisamment-long-pour-hs256';
const FAST = { tickMs: 50, readyCheckMs: 2000 };
const WAIT = 3000;

async function registerHttp(server: Server, name = uniqueName('w')): Promise<{ player: any; token: string }> {
  const res = await call(server.app, 'POST', '/auth/register', { name, password: 'motdepasse123' });
  check(res.status === 201, `POST /auth/register → 201 (obtenu : ${res.status})`, 'faites d’abord passer la partie HTTP du TP6.');
  return res.body;
}

describe('TP6 — Sécurité : WebSocket, anti-triche et arrêt propre', () => {
  it('WebSocket authentifié : ?token= valide → welcome ; ?playerId=, sans jeton ou jeton invalide → 4401', T, async (t) => {
    const server = await startServer(t, { auth: { jwtSecret: SECRET }, engine: FAST });
    const a = await registerHttp(server);
    const ws = await connectPlayer(t, server, `token=${a.token}`);
    checkEqual(ws.messages[0].player.id, a.player.id, 'welcome.player.id = joueur du jeton', 'le joueur est celui du champ sub du JWT, jamais un paramètre choisi par le client.');
    for (const query of [`playerId=${a.player.id}`, '', 'token=abc.def.ghi']) {
      const c = await connectWs(t, `${server.ws}/ws?${query}`);
      checkEqual((await c.waitClose(WAIT))?.code, 4401, `code de fermeture pour /ws?${query.replace(a.player.id, '<id>') || '(rien)'}`, 'vérifiez le jeton au handshake ; socket.close(4401, raison).');
    }
  });

  it('Anti-spam : plus de 10 queue:join / queue:leave en 30 s → error RATE_LIMITED', T, async (t) => {
    const server = await startServer(t, { engine: { ...FAST, tickMs: 60_000 } });
    const p = await createPlayer(server.app);
    const ws = await connectPlayer(t, server, `playerId=${p.id}`);
    for (let i = 0; i < 5; i++) {
      ws.send({ type: 'queue:join', mode: '1v1' });
      await ws.next('queue:joined', WAIT, `queue:join n° ${i + 1} accepté`);
      ws.send({ type: 'queue:leave' });
      await ws.next('queue:left', WAIT, `queue:leave n° ${i + 1} accepté`);
    }
    ws.send({ type: 'queue:join', mode: '1v1' });
    const err = await ws.next('error', WAIT, '11e action de file en moins de 30 s → error', 'une fenêtre glissante par joueur (10 actions / 30 s).');
    checkEqual(err.code, 'RATE_LIMITED', 'code de l’erreur');
    checkEqual(server.app.engine.getPlayerState(p.id), 'idle', 'l’action refusée n’a pas été exécutée');
  });

  it('Anti-triche : un joueur ne peut ni accepter ni déclarer le match des autres', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const [a, b, m] = [await createPlayer(server.app), await createPlayer(server.app), await createPlayer(server.app)];
    const wa = await connectPlayer(t, server, `playerId=${a.id}`);
    const wb = await connectPlayer(t, server, `playerId=${b.id}`);
    const wm = await connectPlayer(t, server, `playerId=${m.id}`);
    wa.send({ type: 'queue:join', mode: '1v1' });
    wb.send({ type: 'queue:join', mode: '1v1' });
    const { matchId } = await wa.next('match:found', WAIT, 'match:found');
    wm.send({ type: 'match:accept', matchId });
    checkEqual((await wm.next('error', WAIT, 'accepter le match d’un autre → error')).code, 'NOT_PARTICIPANT', 'code de l’erreur');
    wa.send({ type: 'match:accept', matchId });
    wb.send({ type: 'match:accept', matchId });
    await wa.next('match:started', WAIT, 'match:started');
    wm.send({ type: 'match:report', matchId, result: 'loss' });
    checkEqual((await wm.next('error', WAIT, 'déclarer le résultat du match d’un autre → error')).code, 'NOT_PARTICIPANT', 'code de l’erreur');
    wa.send({ type: 'match:report', matchId, result: 'win' });
    wa.send({ type: 'match:report', matchId, result: 'loss' });
    checkEqual((await wa.next('error', WAIT, 'déclarer deux fois → error')).code, 'ALREADY_REPORTED', 'code de l’erreur');
  });

  it('Parcours complet authentifié : inscription, file, match, résultat', T, async (t) => {
    const server = await startServer(t, { auth: { jwtSecret: SECRET }, engine: FAST });
    const a = await registerHttp(server);
    const b = await registerHttp(server);
    const wa = await connectPlayer(t, server, `token=${a.token}`);
    const wb = await connectPlayer(t, server, `token=${b.token}`);
    wa.send({ type: 'queue:join', mode: '1v1' });
    wb.send({ type: 'queue:join', mode: '1v1' });
    const { matchId } = await wa.next('match:found', WAIT, 'match:found');
    wa.send({ type: 'match:accept', matchId });
    wb.send({ type: 'match:accept', matchId });
    await wb.next('match:started', WAIT, 'match:started');
    wa.send({ type: 'match:report', matchId, result: 'draw' });
    wb.send({ type: 'match:report', matchId, result: 'draw' });
    checkEqual((await wb.next('match:finished', WAIT, 'match:finished')).result, 'draw', 'résultat du match nul');
  });

  it('app.close() ferme les WebSocket (code 1001) et les flux SSE', T, async (t) => {
    const server = await startServer(t, { engine: FAST });
    const p = await createPlayer(server.app);
    const ws = await connectPlayer(t, server, `playerId=${p.id}`);
    const sse = await openSseClient(t, `${server.http}/events/queue`);
    await sse.next('queue', WAIT, 'événement queue initial');
    const started = Date.now();
    await Promise.race([server.app.close(), new Promise((r) => setTimeout(r, 4000))]);
    check(Date.now() - started < 3500, `app.close() se termine rapidement malgré les connexions ouvertes (${Date.now() - started} ms)`, 'fermez vous-même WebSocket et flux SSE dans un hook preClose / onClose.');
    checkEqual((await ws.waitClose(WAIT))?.code, 1001, 'code de fermeture des WebSocket à l’arrêt', 'socket.close(1001, …) pour chaque connexion.');
    const deadline = Date.now() + WAIT;
    while (!sse.ended && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    check(sse.ended, 'le flux SSE est terminé à l’arrêt du serveur');
  });

  it('Dockerfile multi-stage (node:24-alpine, dépendances de prod, USER node) et .dockerignore', T, async () => {
    const path = join(ROOT, 'Dockerfile');
    check(existsSync(path), 'un Dockerfile à la racine du projet');
    const text = readFileSync(path, 'utf8');
    const froms = text.match(/^\s*FROM\s+\S+/gim) ?? [];
    check(froms.length >= 2, `au moins deux étapes (FROM) (trouvé : ${froms.length})`, 'une étape pour installer les dépendances, une étape finale légère.');
    check(froms.every((f) => /node:24-alpine/i.test(f)), `images de base node:24-alpine (trouvé : ${show(froms)})`);
    check(/pnpm\s+install[^\n]*--prod/i.test(text), 'installation des seules dépendances de production (pnpm install --prod)');
    check(/^\s*USER\s+node\b/im.test(text), 'le conteneur ne tourne pas en root (USER node)');
    const ignore = join(ROOT, '.dockerignore');
    check(existsSync(ignore) && /node_modules/.test(readFileSync(ignore, 'utf8')), 'un .dockerignore qui exclut au moins node_modules');
  });
});
