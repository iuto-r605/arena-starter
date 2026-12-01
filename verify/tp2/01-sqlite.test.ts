import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { errorLine, runNode, tempDir, throwIfTodo } from '../helpers/fs.ts';
import { call, check, checkEqual, closeQuietly, createPlayer, makeApp, ROOT, show } from '../helpers/index.ts';

const T = { timeout: 15_000 };

describe('TP2 — Persistance SQLite', () => {
  it('Le dossier migrations/ contient des migrations SQL numérotées (NNN_nom.sql)', T, async () => {
    const dir = join(ROOT, 'migrations');
    check(existsSync(dir), 'un dossier migrations/ à la racine du projet', 'une migration = un fichier SQL versionné, ex. 001_init.sql.');
    const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f));
    check(files.length >= 1, `au moins une migration NNN_nom.sql (trouvé : ${show(readdirSync(dir))})`);
  });

  it('buildApp({ db: \':memory:\' }) fonctionne et deux applications ne partagent pas leurs données', T, async (t) => {
    const app1 = await makeApp(t, { db: ':memory:' });
    const app2 = await makeApp(t, { db: ':memory:' });
    const p = await createPlayer(app1);
    const res = await call(app2, 'GET', `/players/${p.id}`);
    check(res.status === 404, `un joueur créé dans une base ne doit pas exister dans une autre (obtenu : ${res.status})`, 'chaque appel à buildApp ouvre sa propre base (pas de variable globale partagée).');
  });

  it('Les données survivent à un redémarrage (même fichier de base)', T, async (t) => {
    const path = join(tempDir(t), 'arena.db');
    const app1 = await makeApp(t, { db: path });
    const a = await createPlayer(app1);
    const b = await createPlayer(app1);
    const match = (await call(app1, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: [b.id], scoreA: 0 })).body?.match;
    check(match?.id, 'POST /matches répond 201 { match }');
    await closeQuietly(app1);

    const app2 = await makeApp(t, { db: path });
    const pa = await call(app2, 'GET', `/players/${a.id}`);
    checkEqual([pa.status, pa.body?.elo, pa.body?.losses], [200, 1184, 1], 'joueur relu après redémarrage [statut, elo, défaites]', 'buildApp({ db: chemin }) ouvre le fichier ; les migrations déjà appliquées ne sont pas rejouées.');
    const matches = await call(app2, 'GET', `/players/${b.id}/matches`);
    checkEqual(matches.body?.map((m: { id: string }) => m.id), [match.id], 'matchs relus après redémarrage');
    const history = await call(app2, 'GET', `/players/${b.id}/elo-history`);
    checkEqual(history.body?.map((p: { elo: number }) => p.elo), [1200, 1216], 'historique Elo relu après redémarrage');
  });

  it('Enregistrer un match est atomique (transaction)', T, async (t) => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.isOpen && db.close());
    const app = await makeApp(t, { db });
    const [a, b, c] = [await createPlayer(app), await createPlayer(app), await createPlayer(app)];
    // Panne simulée : toute mise à jour du joueur B échoue.
    try {
      db.exec(`CREATE TRIGGER verify_panne BEFORE UPDATE ON players WHEN OLD.id = '${b.id}'
               BEGIN SELECT RAISE(ABORT, 'panne simulée'); END;`);
    } catch (error) {
      check(false, `une table « players » avec une colonne « id » (erreur : ${(error as Error).message})`, 'le schéma imposé par l’énoncé : table players(id, name, elo, …).');
    }
    const res = await call(app, 'POST', '/matches', { mode: '2v2', teamA: [a.id, c.id], teamB: [b.id, (await createPlayer(app)).id], scoreA: 1 });
    check(res.status >= 500, `la requête échoue (500) quand une écriture échoue (obtenu : ${res.status})`);
    check(res.body?.error?.code === 'INTERNAL', `format d’erreur { error: { code: 'INTERNAL' } } (obtenu : ${show(res.body)})`);
    for (const p of [a, c]) {
      const after = (await call(app, 'GET', `/players/${p.id}`)).body;
      checkEqual([after.elo, after.wins], [1200, 0], 'Elo et victoires d’un joueur de l’équipe A après l’échec', 'lecture des Elo, insertion du match et mises à jour dans UNE transaction (BEGIN / COMMIT / ROLLBACK).');
    }
    checkEqual((await call(app, 'GET', `/players/${a.id}/matches`)).body, [], 'aucun match enregistré après l’échec');
    checkEqual((await call(app, 'GET', `/players/${a.id}/elo-history`)).body?.length, 1, 'aucun point d’historique ajouté après l’échec');
    db.exec('DROP TRIGGER verify_panne');
    const ok = await call(app, 'POST', '/matches', { mode: '1v1', teamA: [a.id], teamB: [b.id], scoreA: 1 });
    check(ok.status === 201, `la base reste utilisable après un ROLLBACK (obtenu : ${ok.status})`, 'une transaction ouverte et jamais terminée bloque les suivantes.');
  });

  it('Le classement est paginé côté SQL (150 joueurs)', T, async (t) => {
    const app = await makeApp(t, { db: ':memory:' });
    for (let i = 0; i < 150; i++) await createPlayer(app, `j${String(i).padStart(3, '0')}`);
    const p2 = await call(app, 'GET', '/leaderboard?page=2&pageSize=100');
    checkEqual([p2.body?.total, p2.body?.items?.length], [150, 50], 'page 2 (pageSize 100) : [total, nombre d’éléments]', 'LIMIT / OFFSET et COUNT(*).');
    checkEqual([p2.body.items[0].rank, p2.body.items[0].name], [101, 'j100'], 'premier élément de la page 2 [rang, nom]');
  });

  it('Deux créations simultanées du même nom : une seule réussit (409 pour l’autre)', T, async (t) => {
    const app = await makeApp(t, { db: ':memory:' });
    const results = await Promise.all([1, 2, 3].map(() => call(app, 'POST', '/players', { name: 'jumeau' })));
    checkEqual(results.map((r) => r.status).sort(), [201, 409, 409], 'statuts des 3 créations simultanées', 'l’unicité doit être garantie par la base (contrainte UNIQUE), pas seulement par un SELECT préalable.');
  });

  it('pnpm seed [chemin] crée des joueurs de démo', T, async (t) => {
    const path = join(tempDir(t), 'seed.db');
    const run = await runNode(['src/cli/seed.ts', path], { timeoutMs: 12_000 });
    throwIfTodo(run);
    check(run.code === 0, `node src/cli/seed.ts <chemin> se termine avec le code 0 (obtenu : ${run.code}) ${errorLine(run)}`, 'le script « seed » de package.json lance src/cli/seed.ts ; le chemin de la base est son premier argument.');
    const app = await makeApp(t, { db: path });
    const board = await call(app, 'GET', '/leaderboard');
    check(board.body?.total >= 10, `au moins 10 joueurs de démo (obtenu : ${board.body?.total})`);
  });

  it('Vos propres tests (test/*.test.ts) : au moins 5 tests, tous verts', T, async () => {
    const run = await runNode(['--test', '--test-reporter=tap', 'test/**/*.test.ts'], { timeoutMs: 14_000 });
    const count = (label: string): number => Number(run.stdout.match(new RegExp(`^# ${label} (\\d+)$`, 'm'))?.[1] ?? 0);
    const pass = count('pass');
    const fail = count('fail');
    check(pass + fail >= 5, `au moins 5 tests dans test/ (trouvé : ${pass + fail})`, 'tests unitaires (Elo) et d’intégration (app.inject) avec node:test, lancés par pnpm test.');
    check(fail === 0 && run.code === 0, `tous vos tests passent (${fail} en échec)`, 'lancez pnpm test pour voir le détail.');
  });
});

