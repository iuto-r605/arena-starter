import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { ROOT } from './index.ts';

/** Dossier temporaire supprimé à la fin du test. */
export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'arena-verify-'));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Windows peut garder un verrou quelques instants : sans importance.
    }
  });
  return dir;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Environnement sans NODE_TEST_CONTEXT (sinon un node --test imbriqué se croit enfant du nôtre). */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

/** Lance `node <args>` à la racine du projet. */
export function runNode(args: string[], options: { timeoutMs: number; env?: Record<string, string> }): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      args,
      { cwd: ROOT, timeout: options.timeoutMs, env: cleanEnv(options.env), maxBuffer: 20 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/** Si le processus s'est arrêté sur un TODO(…), le signaler comme « pas encore implémenté ». */
export function throwIfTodo(run: RunResult): void {
  const todo = /TODO\([^)]*\)[^\n]*/.exec(run.stderr);
  if (run.code !== 0 && todo) throw new Error(todo[0].trim());
}

/** Première ligne d'erreur utile de la sortie d'erreur (pas la pile d'appels). */
export function errorLine(run: RunResult): string {
  return run.stderr.split('\n').find((l) => /error|erreur/i.test(l))?.trim() ?? run.stderr.split('\n')[0] ?? '';
}
