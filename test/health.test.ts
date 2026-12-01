// Exemple de test d'intégration avec node:test et app.inject.
// Ajoutez vos propres tests dans ce dossier (fichiers *.test.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.ts';

describe('santé', () => {
  it('GET /health répond { status: "ok" }', async (t) => {
    const app = buildApp();
    t.after(() => app.close());
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: 'ok' });
  });
});
