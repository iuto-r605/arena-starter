import { describe, it } from 'node:test';
import { call, check, checkEqual, checkError, createPlayer, makeApp, show, uniqueName } from '../helpers/index.ts';

const T = { timeout: 10_000 };

describe('TP1 — API REST : joueurs, matchs, classement', () => {
  it('POST /players crée un joueur (201, Elo 1200, compteurs à 0)', T, async (t) => {
    const app = await makeApp(t);
    const name = uniqueName('alice');
    const res = await call(app, 'POST', '/players', { name });
    check(res.status === 201, `POST /players répond 201 (obtenu : ${res.status} ${show(res.body)})`, 'reply.code(201).');
    checkEqual(
      { ...res.body, id: typeof res.body.id },
      { id: 'string', name, elo: 1200, wins: 0, losses: 0, draws: 0, disputes: 0 },
      'le joueur créé',
      'Player = { id, name, elo, wins, losses, draws, disputes } (voir le contrat OpenAPI).',
    );
  });

  it('POST /players valide le nom (400 VALIDATION) et refuse un doublon (409 CONFLICT)', T, async (t) => {
    const app = await makeApp(t);
    for (const name of ['a', 'x'.repeat(21), 'avec espace', '']) {
      checkError(await call(app, 'POST', '/players', { name }), 400, 'VALIDATION', `POST /players { name: ${show(name)} }`);
    }
    checkError(await call(app, 'POST', '/players', {}), 400, 'VALIDATION', 'POST /players sans nom');
    const name = uniqueName('bob');
    await createPlayer(app, name);
    checkError(await call(app, 'POST', '/players', { name }), 409, 'CONFLICT', 'POST /players avec un nom déjà pris');
  });

  it('GET /players/:id renvoie le profil, ou 404 NOT_FOUND', T, async (t) => {
    const app = await makeApp(t);
    const player = await createPlayer(app);
    const res = await call(app, 'GET', `/players/${player.id}`);
    check(res.status === 200, `GET /players/:id répond 200 (obtenu : ${res.status})`);
    checkEqual(res.body, player, 'le profil renvoyé est celui du joueur créé');
    checkError(await call(app, 'GET', '/players/inconnu-123'), 404, 'NOT_FOUND', 'GET /players/inconnu-123');
  });

  it('POST /matches (1v1) enregistre le match et met à jour Elo et compteurs', T, async (t) => {
    const app = await makeApp(t);
    const a = await createPlayer(app);
    const b = await createPlayer(app);
    const res = await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: [b.id], scoreA: 1 });
    check(res.status === 201 && res.body?.match, `POST /matches répond 201 { match } (obtenu : ${res.status} ${show(res.body)})`);
    const m = res.body.match;
    check(typeof m.id === 'string' && typeof m.playedAt === 'string', 'le match a un id et une date playedAt (ISO 8601)');
    checkEqual(
      { mode: m.mode, teamA: m.teamA, teamB: m.teamB, scoreA: m.scoreA, status: m.status },
      { mode: '1v1', teamA: [a.id], teamB: [b.id], scoreA: 1, status: 'finished' },
      'les champs du MatchRecord',
    );
    checkEqual(
      m.eloChanges,
      { [a.id]: { before: 1200, after: 1216 }, [b.id]: { before: 1200, after: 1184 } },
      'eloChanges',
      'un objet indexé par id de joueur : { before, after }.',
    );
    const pa = (await call(app, 'GET', `/players/${a.id}`)).body;
    const pb = (await call(app, 'GET', `/players/${b.id}`)).body;
    checkEqual([pa.elo, pa.wins, pa.losses], [1216, 1, 0], 'Elo, victoires, défaites du gagnant');
    checkEqual([pb.elo, pb.wins, pb.losses], [1184, 0, 1], 'Elo, victoires, défaites du perdant');
  });

  it('POST /matches (2v2) applique l’Elo d’équipe ; un nul incrémente draws', T, async (t) => {
    const app = await makeApp(t);
    const [a1, a2, b1, b2] = [await createPlayer(app), await createPlayer(app), await createPlayer(app), await createPlayer(app)];
    // On décale d'abord l'Elo de a1 avec un match 1v1.
    await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a1.id], teamB: [b2.id], scoreA: 1 }); // a1 1216, b2 1184
    const res = await call(app, 'POST', '/matches', { mode: '2v2', teamA: [a1.id, a2.id], teamB: [b1.id, b2.id], scoreA: 0.5 });
    check(res.status === 201, `POST /matches 2v2 répond 201 (obtenu : ${res.status} ${show(res.body)})`);
    const ch = res.body.match.eloChanges;
    // Moyennes 1208 vs 1192 → nul : variation de A = round(32 × (0.5 − 0.523)) = −1.
    checkEqual(
      [ch[a1.id].after, ch[a2.id].after, ch[b1.id].after, ch[b2.id].after],
      [1215, 1199, 1201, 1185],
      'Elo après un nul 2v2 (moyennes 1208 contre 1192)',
      'chaque joueur reçoit la variation de son équipe, calculée sur les Elo moyens.',
    );
    const p = (await call(app, 'GET', `/players/${a2.id}`)).body;
    checkEqual([p.wins, p.losses, p.draws], [0, 0, 1], 'compteurs après un nul');
  });

  it('POST /matches refuse les matchs incohérents (400) et les joueurs inconnus (404)', T, async (t) => {
    const app = await makeApp(t);
    const [a, b, c] = [await createPlayer(app), await createPlayer(app), await createPlayer(app)];
    checkError(await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id, c.id], teamB: [b.id], scoreA: 1 }), 400, 'VALIDATION', '1v1 avec 2 joueurs en équipe A');
    checkError(await call(app, 'POST', '/matches', { mode: '2v2', teamA: [a.id], teamB: [b.id], scoreA: 1 }), 400, 'VALIDATION', '2v2 avec 1 joueur par équipe');
    checkError(await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: [a.id], scoreA: 1 }), 400, 'VALIDATION', 'un joueur contre lui-même');
    checkError(await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: [b.id], scoreA: 2 }), 400, 'VALIDATION', 'scoreA = 2');
    checkError(await call(app, 'POST', '/matches', { mode: '3v3', teamA: [a.id], teamB: [b.id], scoreA: 1 }), 400, 'VALIDATION', 'mode inconnu');
    checkError(await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: ['fantome'], scoreA: 1 }), 404, 'NOT_FOUND', 'joueur inexistant');
    const pa = (await call(app, 'GET', `/players/${a.id}`)).body;
    checkEqual([pa.elo, pa.wins], [1200, 0], 'aucun effet de bord après une requête refusée', 'validez tout avant de modifier quoi que ce soit.');
  });

  it('GET /players/:id/matches liste les matchs du plus récent au plus ancien', T, async (t) => {
    const app = await makeApp(t);
    const [a, b, c] = [await createPlayer(app), await createPlayer(app), await createPlayer(app)];
    const m1 = (await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: [b.id], scoreA: 1 })).body.match;
    const m2 = (await call(app, 'POST', '/matches', { mode: '1v1', teamA: [c.id], teamB: [a.id], scoreA: 0.5 })).body.match;
    const res = await call(app, 'GET', `/players/${a.id}/matches`);
    check(res.status === 200 && Array.isArray(res.body), `GET /players/:id/matches répond 200 avec un tableau (obtenu : ${res.status})`);
    checkEqual(res.body.map((m: { id: string }) => m.id), [m2.id, m1.id], 'ids des matchs, du plus récent au plus ancien');
    checkEqual((await call(app, 'GET', `/players/${b.id}/matches`)).body.length, 1, 'nombre de matchs de b');
    checkError(await call(app, 'GET', '/players/inconnu/matches'), 404, 'NOT_FOUND', 'GET /players/inconnu/matches');
  });

  it('GET /players/:id/elo-history inclut le point initial puis un point par match', T, async (t) => {
    const app = await makeApp(t);
    const [a, b] = [await createPlayer(app), await createPlayer(app)];
    let res = await call(app, 'GET', `/players/${a.id}/elo-history`);
    check(res.status === 200 && Array.isArray(res.body), `GET /players/:id/elo-history répond 200 avec un tableau (obtenu : ${res.status})`);
    checkEqual(res.body.map((p: { elo: number }) => p.elo), [1200], 'historique d’un nouveau joueur', 'le point initial { at, elo: 1200 } est inclus.');
    await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: [b.id], scoreA: 1 });
    await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: [b.id], scoreA: 0 });
    res = await call(app, 'GET', `/players/${a.id}/elo-history`);
    checkEqual(res.body.map((p: { elo: number }) => p.elo), [1200, 1216, 1199], 'historique après une victoire puis une défaite', 'ordre chronologique, un point { at, elo } par match.');
    check(res.body.every((p: { at: unknown }) => typeof p.at === 'string' && !Number.isNaN(Date.parse(p.at as string))), 'chaque point a une date `at` au format ISO 8601');
    checkError(await call(app, 'GET', '/players/inconnu/elo-history'), 404, 'NOT_FOUND', 'GET /players/inconnu/elo-history');
  });

  it('GET /leaderboard est trié (Elo décroissant puis nom) et paginé', T, async (t) => {
    const app = await makeApp(t);
    const names = ['delta', 'alpha', 'charlie', 'bravo', 'echo'].map((n) => `${n}_${Math.random().toString(36).slice(2, 6)}`);
    const players = [];
    for (const n of names) players.push(await createPlayer(app, n));
    // echo bat delta → echo 1216, delta 1184 ; les autres restent à 1200.
    await call(app, 'POST', '/matches', { mode: '1v1', teamA: [players[4].id], teamB: [players[0].id], scoreA: 1 });
    const res = await call(app, 'GET', '/leaderboard?page=1&pageSize=3');
    check(res.status === 200, `GET /leaderboard répond 200 (obtenu : ${res.status})`);
    checkEqual({ page: res.body.page, pageSize: res.body.pageSize, total: res.body.total }, { page: 1, pageSize: 3, total: 5 }, 'métadonnées de la page');
    checkEqual(
      res.body.items.map((e: { rank: number; name: string; elo: number }) => [e.rank, e.name, e.elo]),
      [[1, names[4], 1216], [2, names[1], 1200], [3, names[3], 1200]],
      'page 1 : [rang, nom, elo]',
      'à Elo égal, tri par nom croissant ; rang à partir de 1.',
    );
    const entry = res.body.items[0];
    checkEqual(Object.keys(entry).sort(), ['draws', 'elo', 'id', 'losses', 'name', 'rank', 'wins'], 'champs d’une entrée du classement');
    const p2 = await call(app, 'GET', '/leaderboard?page=2&pageSize=3');
    checkEqual(p2.body.items.map((e: { rank: number }) => e.rank), [4, 5], 'rangs de la page 2', 'le rang tient compte de la page.');
    const def = await call(app, 'GET', '/leaderboard');
    checkEqual([def.body.page, def.body.pageSize], [1, 20], 'valeurs par défaut page=1, pageSize=20');
    checkError(await call(app, 'GET', '/leaderboard?pageSize=101'), 400, 'VALIDATION', 'pageSize > 100');
    checkError(await call(app, 'GET', '/leaderboard?page=0'), 400, 'VALIDATION', 'page = 0');
  });

  it('Les erreurs et routes inconnues suivent le format unique ; CORS autorise le client', T, async (t) => {
    const app = await makeApp(t);
    checkError(await call(app, 'GET', '/route/inexistante'), 404, 'NOT_FOUND', 'GET /route/inexistante');
    const res = await app.inject({ method: 'GET', url: '/leaderboard', headers: { origin: 'http://localhost:8080' } });
    checkEqual(res.headers['access-control-allow-origin'], 'http://localhost:8080', 'en-tête Access-Control-Allow-Origin pour le client', '@fastify/cors est déjà enregistré dans app.ts : ne le supprimez pas.');
  });
});
