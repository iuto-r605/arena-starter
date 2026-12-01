import { createReadStream } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { errorLine, runNode, tempDir, throwIfTodo } from '../helpers/fs.ts';
import { HEADER, historyCsv, writeHistoryCsv } from '../helpers/history.ts';
import { call, check, checkEqual, checkError, importExport, makeApp, show } from '../helpers/index.ts';
import { openSseClient, startServer } from '../helpers/realtime.ts';

const T = { timeout: 15_000 };

const SMALL = [
  HEADER,
  '2025-03-01T10:00:00.000Z,1v1,alice,bob,1',
  '2025-03-01T10:05:00.000Z,2v2,alice|carla,bob|dan,0.5',
  '2025-03-01T10:10:00.000Z,1v1,dan,alice,0',
  '2025-03-01T10:15:00.000Z,2v2,bob|dan,alice|carla,1',
].join('\n');

type TeamElo = (a: number[], b: number[], s: 0 | 0.5 | 1) => { a: number[]; b: number[] };

/** Rejoue SMALL avec VOTRE computeTeamElo : c'est le résultat attendu de l'import. */
async function expectedSmall(): Promise<Record<string, number>> {
  const computeTeamElo = await importExport<TeamElo>('domain/elo.ts', 'computeTeamElo');
  const elo: Record<string, number> = {};
  for (const line of SMALL.split('\n').slice(1)) {
    const [, , a, b, s] = line.split(',');
    const ta = a.split('|');
    const tb = b.split('|');
    const r = computeTeamElo(ta.map((n) => elo[n] ?? 1200), tb.map((n) => elo[n] ?? 1200), Number(s) as 0 | 0.5 | 1);
    ta.forEach((n, i) => (elo[n] = r.a[i]));
    tb.forEach((n, i) => (elo[n] = r.b[i]));
  }
  return elo;
}

const csvHeaders = { 'content-type': 'text/csv' };

/** POST d'un fichier en stream sur un vrai serveur HTTP. */
function postFile(url: string, path: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'POST', headers: csvHeaders }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (text += c));
      res.on('end', () => {
        let body: any;
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on('error', reject);
    createReadStream(path).pipe(req);
  });
}

function getRaw(url: string): Promise<{ status: number; headers: IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    httpRequest(url, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
    })
      .on('error', reject)
      .end();
  });
}

describe('TP5 — Streams : import de l’historique et export du classement', () => {
  it('POST /admin/import (text/csv) importe les matchs et recalcule les Elo', T, async (t) => {
    const app = await makeApp(t);
    const res = await call(app, 'POST', '/admin/import', SMALL, csvHeaders);
    check(res.status === 200, `POST /admin/import répond 200 (obtenu : ${res.status} ${show(res.body)})`, 'enregistrez un content type parser pour text/csv qui transmet le flux brut.');
    checkEqual({ ...res.body, durationMs: typeof res.body.durationMs }, { imported: 4, invalid: 0, players: 4, durationMs: 'number' }, 'réponse { imported, invalid, players, durationMs }', 'players = nombre de joueurs créés par l’import.');
    const expected = await expectedSmall();
    const board = await call(app, 'GET', '/leaderboard');
    const actual = Object.fromEntries(board.body.items.map((e: any) => [e.name, e.elo]));
    checkEqual(actual, expected, 'Elo après import (rejoué dans l’ordre du fichier)', 'traitez les lignes dans l’ordre ; chaque match part des Elo mis à jour par les précédents.');
  });

  it('Les lignes invalides sont comptées et ignorées ; sans en-tête → 400', T, async (t) => {
    const app = await makeApp(t);
    const lines = [
      HEADER,
      '2025-03-01T10:00:00.000Z,1v1,alice,bob,1',
      '2025-03-01T10:01:00.000Z,3v3,alice,bob,1',
      '2025-03-01T10:02:00.000Z,1v1,alice|carla,bob,1',
      '2025-03-01T10:03:00.000Z,1v1,alice,bob,2',
      'hier,1v1,alice,bob,1',
      '2025-03-01T10:04:00.000Z,1v1,alice,bob',
      '2025-03-01T10:05:00.000Z,2v2,alice|bob,alice|carla,0',
      '2025-03-01T10:06:00.000Z,1v1,a!,bob,1',
      '',
      '2025-03-01T10:07:00.000Z,1v1,bob,alice,0.5',
    ];
    const res = await call(app, 'POST', '/admin/import', lines.join('\n'), csvHeaders);
    checkEqual([res.status, res.body?.imported, res.body?.invalid], [200, 2, 7], '[statut, imported, invalid]', 'une ligne invalide est comptée puis ignorée ; les lignes vides sont ignorées sans être comptées.');
    checkError(await call(app, 'POST', '/admin/import', '2025-03-01T10:00:00.000Z,1v1,alice,bob,1\n', csvHeaders), 400, 'VALIDATION', 'fichier sans en-tête');
  });

  it('Les lignes coupées entre deux morceaux (chunks) sont reconstituées', T, async (t) => {
    const app = await makeApp(t);
    const text = SMALL.replaceAll('\n', '\r\n');
    const chunks: string[] = [];
    for (let i = 0; i < text.length; i += 7) chunks.push(text.slice(i, i + 7));
    const res = await app.inject({ method: 'POST', url: '/admin/import', headers: csvHeaders, payload: Readable.from(chunks) });
    const body = res.json();
    checkEqual([res.statusCode, body.imported, body.invalid], [200, 4, 0], '[statut, imported, invalid] avec des chunks de 7 octets et des fins de ligne \\r\\n', 'gardez la fin de ligne incomplète d’un chunk pour le suivant ; retirez le \\r final.');
    const board = (await app.inject({ method: 'GET', url: '/leaderboard' })).json();
    checkEqual(Object.fromEntries(board.items.map((e: any) => [e.name, e.elo])), await expectedSmall(), 'Elo après import par petits morceaux');
  });

  it('Les matchs importés apparaissent dans les profils, historiques et compteurs', T, async (t) => {
    const app = await makeApp(t);
    await call(app, 'POST', '/admin/import', SMALL, csvHeaders);
    const board = (await call(app, 'GET', '/leaderboard')).body.items;
    const alice = board.find((e: any) => e.name === 'alice');
    const profile = (await call(app, 'GET', `/players/${alice.id}`)).body;
    checkEqual([profile.wins, profile.losses, profile.draws], [2, 1, 1], 'victoires, défaites, nuls d’alice');
    const matches = (await call(app, 'GET', `/players/${alice.id}/matches`)).body;
    checkEqual(matches.map((m: any) => m.playedAt), ['2025-03-01T10:15:00.000Z', '2025-03-01T10:10:00.000Z', '2025-03-01T10:05:00.000Z', '2025-03-01T10:00:00.000Z'], 'matchs d’alice (du plus récent au plus ancien), avec la date du fichier');
    const history = (await call(app, 'GET', `/players/${alice.id}/elo-history`)).body;
    checkEqual([history.length, history.at(-1)?.elo], [5, alice.elo], 'historique Elo : point initial + 4 matchs, dernier point = Elo actuel');
  });

  it('Import de 40 000 lignes en stream sans bloquer la boucle d’événements', T, async (t) => {
    const dir = tempDir(t);
    const file = join(dir, 'history.csv');
    await writeHistoryCsv(file, { matches: 40_000, players: 800, seed: 3 });
    const server = await startServer(t, { engine: { tickMs: 50 } });
    let last = performance.now();
    let maxGap = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
    }, 10);
    t.after(() => clearInterval(timer));
    const res = await postFile(`${server.http}/admin/import`, file);
    clearInterval(timer);
    check(res.status === 200, `l’import d’un gros fichier répond 200 (obtenu : ${res.status} ${show(res.body)})`, 'ne lisez pas tout le corps en mémoire (limite de 1 Mo de Fastify) : consommez le flux de la requête.');
    checkEqual([res.body.imported, res.body.players], [40_000, 800], '[imported, players]');
    check(maxGap < 600, `la boucle d’événements n’est jamais bloquée plus de 600 ms (pire attente mesurée : ${Math.round(maxGap)} ms)`, 'pipeline + insertion par lots (≈ 1000 lignes) dans des transactions courtes ; pas de traitement synchrone de tout le fichier.');
  });

  it('CLI : node src/cli/import-history.ts <fichier> (base DB_PATH)', T, async (t) => {
    const dir = tempDir(t);
    const file = join(dir, 'h.csv');
    const db = join(dir, 'cli.db');
    await writeHistoryCsv(file, { matches: 500, players: 40, seed: 11 });
    const run = await runNode(['src/cli/import-history.ts', file], { timeoutMs: 12_000, env: { DB_PATH: db } });
    throwIfTodo(run);
    check(run.code === 0, `la commande se termine avec le code 0 (obtenu : ${run.code}) ${errorLine(run)}`, 'lisez process.argv[2] et la variable d’environnement DB_PATH.');
    const app = await makeApp(t, { db });
    checkEqual((await call(app, 'GET', '/leaderboard')).body.total, 40, 'nombre de joueurs dans la base après l’import en ligne de commande');
  });

  it('GET /leaderboard.csv renvoie le classement complet en CSV, en flux', T, async (t) => {
    const server = await startServer(t);
    await call(server.app, 'POST', '/admin/import', historyCsv({ matches: 3000, players: 250, seed: 5 }), csvHeaders);
    const res = await getRaw(`${server.http}/leaderboard.csv`);
    check(res.status === 200 && String(res.headers['content-type']).startsWith('text/csv'), `200 avec Content-Type text/csv (obtenu : ${res.status} ${res.headers['content-type']})`);
    const lines = res.text.trim().split(/\r?\n/);
    checkEqual(lines[0].split(',').slice(0, 3), ['rank', 'name', 'elo'], 'en-tête (3 premières colonnes)');
    checkEqual(lines.length, 251, 'nombre de lignes (en-tête + 250 joueurs)');
    const rows = lines.slice(1).map((l) => l.split(','));
    const sorted = rows.every((r, i) => Number(r[0]) === i + 1 && (i === 0 || Number(rows[i - 1][2]) > Number(r[2]) || (Number(rows[i - 1][2]) === Number(r[2]) && rows[i - 1][1] < r[1])));
    check(sorted, 'lignes triées (Elo décroissant puis nom), rangs 1, 2, 3…');
    const top = (await call(server.app, 'GET', '/leaderboard?pageSize=1')).body.items[0];
    checkEqual(rows[0].slice(1, 3), [top.name, String(top.elo)], 'première ligne = premier du classement');
    checkEqual(res.headers['transfer-encoding'], 'chunked', 'réponse envoyée en flux (Transfer-Encoding: chunked)', 'reply.send(unReadable) : pas de chaîne construite en entier en mémoire.');
  });

  it('Après un import, le flux SSE du classement est mis à jour', T, async (t) => {
    const server = await startServer(t);
    const sse = await openSseClient(t, `${server.http}/events/leaderboard`);
    await sse.next('leaderboard', 3000, 'événement leaderboard initial');
    await call(server.app, 'POST', '/admin/import', SMALL, csvHeaders);
    const update = await sse.next('leaderboard', 3000, 'un événement leaderboard après l’import', 'émettez un événement sur le bus à la fin de l’import.');
    checkEqual(update.length, 4, 'nombre de joueurs dans le classement diffusé');
  });
});
