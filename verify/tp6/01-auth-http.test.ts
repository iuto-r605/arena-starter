import { describe, it } from 'node:test';
import { call, check, checkEqual, checkError, importExport, makeApp, show, uniqueName } from '../helpers/index.ts';

const T = { timeout: 15_000 };
const SECRET = 'un-secret-de-test-suffisamment-long-pour-hs256';
const AUTH = { auth: { jwtSecret: SECRET } };

async function register(app: any, name = uniqueName('u'), password = 'motdepasse123'): Promise<{ player: any; token: string }> {
  const res = await call(app, 'POST', '/auth/register', { name, password });
  check(res.status === 201 && res.body?.token && res.body?.player?.id, `POST /auth/register → 201 { player, token } (obtenu : ${res.status} ${show(res.body)})`, 'route active seulement si buildApp reçoit { auth: { jwtSecret } }.');
  return res.body;
}

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

describe('TP6 — Sécurité : configuration et authentification HTTP', () => {
  it('loadConfig() lit l’environnement, applique les défauts et liste TOUS les problèmes', T, async () => {
    const loadConfig = await importExport<(env: Record<string, string | undefined>) => any>('config.ts', 'loadConfig');
    const config = loadConfig({ JWT_SECRET: 'x'.repeat(32) });
    checkEqual(config, { port: 3000, dbPath: './data/arena.db', jwtSecret: 'x'.repeat(32), logLevel: 'info' }, 'configuration avec les valeurs par défaut');
    checkEqual(loadConfig({ JWT_SECRET: 'y'.repeat(40), PORT: '8081', DB_PATH: '/tmp/a.db', LOG_LEVEL: 'debug' }).port, 8081, 'PORT converti en nombre');
    let error: any;
    try {
      loadConfig({ PORT: 'abc', JWT_SECRET: 'court' });
    } catch (e) {
      error = e;
    }
    check(error?.name === 'ConfigError', `une ConfigError (name = 'ConfigError') pour une configuration invalide (obtenu : ${error?.name ?? 'aucune erreur'})`);
    check(/PORT/.test(error.message) && /JWT_SECRET/.test(error.message), `le message cite tous les problèmes (PORT ET JWT_SECRET) (obtenu : « ${error.message} »)`, 'accumulez les problèmes dans un tableau avant de lever l’erreur.');
    let missing: any;
    try {
      loadConfig({});
    } catch (e) {
      missing = e;
    }
    check(/JWT_SECRET/.test(missing?.message ?? ''), 'JWT_SECRET absent → ConfigError');
  });

  it('POST /auth/register : 201 { player, token } ; validation et doublon ; POST /players désactivée', T, async (t) => {
    const app = await makeApp(t, AUTH);
    const name = uniqueName('alice');
    const { player, token } = await register(app, name);
    checkEqual([player.name, player.elo], [name, 1200], 'joueur créé');
    check(token.split('.').length === 3, `le token est un JWT (3 parties séparées par des points) (obtenu : ${show(token)})`);
    check(!('password' in player) && !('passwordHash' in player) && !('password_hash' in player), 'le mot de passe (ou son empreinte) n’est jamais renvoyé');
    checkError(await call(app, 'POST', '/auth/register', { name, password: 'motdepasse123' }), 409, 'CONFLICT', 'inscription avec un nom pris');
    checkError(await call(app, 'POST', '/auth/register', { name: uniqueName(), password: 'court' }), 400, 'VALIDATION', 'mot de passe de moins de 8 caractères');
    checkError(await call(app, 'POST', '/auth/register', { name: 'x', password: 'motdepasse123' }), 400, 'VALIDATION', 'nom invalide');
    checkError(await call(app, 'POST', '/players', { name: uniqueName() }), 404, 'NOT_FOUND', 'POST /players en mode authentifié');
  });

  it('POST /auth/login : 200 { token } ; mauvais mot de passe ou inconnu → 401', T, async (t) => {
    const app = await makeApp(t, AUTH);
    const name = uniqueName('bob');
    await register(app, name, 'secret-de-bob');
    const ok = await call(app, 'POST', '/auth/login', { name, password: 'secret-de-bob' });
    check(ok.status === 200 && typeof ok.body?.token === 'string', `connexion réussie → 200 { token } (obtenu : ${ok.status} ${show(ok.body)})`);
    checkError(await call(app, 'POST', '/auth/login', { name, password: 'pas-le-bon' }), 401, 'UNAUTHORIZED', 'mauvais mot de passe');
    checkError(await call(app, 'POST', '/auth/login', { name: 'inconnu_xyz', password: 'peu-importe' }), 401, 'UNAUTHORIZED', 'joueur inconnu');
  });

  it('Plus de 5 tentatives de connexion par minute → 429 RATE_LIMITED', T, async (t) => {
    const app = await makeApp(t, AUTH);
    const name = uniqueName('carl');
    await register(app, name);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await call(app, 'POST', '/auth/login', { name, password: 'faux-mot-de-passe' })).status);
    checkEqual(statuses, [401, 401, 401, 401, 401], 'les 5 premières tentatives sont traitées');
    checkError(await call(app, 'POST', '/auth/login', { name, password: 'motdepasse123' }), 429, 'RATE_LIMITED', '6e tentative dans la minute', '@fastify/rate-limit sur /auth/login (max 5, fenêtre 1 min), erreur au format unique.');
  });

  it('Bearer obligatoire sur POST /matches et /admin/import ; jeton falsifié refusé', T, async (t) => {
    const app = await makeApp(t, AUTH);
    const a = await register(app);
    const b = await register(app);
    const body = { mode: '1v1', teamA: [a.player.id], teamB: [b.player.id], scoreA: 1 };
    checkError(await call(app, 'POST', '/matches', body), 401, 'UNAUTHORIZED', 'POST /matches sans jeton');
    checkError(await call(app, 'POST', '/matches', body, { authorization: 'Bearer pas.un.jeton' }), 401, 'UNAUTHORIZED', 'POST /matches avec un jeton invalide');
    const [h, p, s] = a.token.split('.');
    const forged = JSON.parse(Buffer.from(p, 'base64url').toString());
    forged.sub = b.player.id;
    const tampered = `${h}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${s}`;
    checkError(await call(app, 'POST', '/matches', body, bearer(tampered)), 401, 'UNAUTHORIZED', 'POST /matches avec un jeton dont le contenu a été modifié', 'vérifiez la signature HMAC du jeton (timingSafeEqual).');
    const ok = await call(app, 'POST', '/matches', body, bearer(a.token));
    check(ok.status === 201, `POST /matches avec un jeton valide → 201 (obtenu : ${ok.status} ${show(ok.body)})`);
    checkError(await call(app, 'POST', '/admin/import', 'playedAt,mode,teamA,teamB,scoreA\n', { 'content-type': 'text/csv' }), 401, 'UNAUTHORIZED', 'POST /admin/import sans jeton');
    const imported = await call(app, 'POST', '/admin/import', 'playedAt,mode,teamA,teamB,scoreA\n', { 'content-type': 'text/csv', ...bearer(a.token) });
    check(imported.status === 200, `POST /admin/import avec jeton → 200 (obtenu : ${imported.status})`);
  });

  it('Les routes de lecture restent publiques en mode authentifié', T, async (t) => {
    const app = await makeApp(t, AUTH);
    const a = await register(app);
    for (const url of ['/leaderboard', `/players/${a.player.id}`, `/players/${a.player.id}/matches`, `/players/${a.player.id}/elo-history`]) {
      const res = await call(app, 'GET', url);
      check(res.status === 200, `GET ${url.replace(a.player.id, ':id')} sans jeton → 200 (obtenu : ${res.status})`);
    }
  });
});
