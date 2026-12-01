// pnpm verify [tpN] — lance les suites de vérification (cumulatives).
//   pnpm verify tp3   → verify/tp1, verify/tp2, verify/tp3
//   pnpm verify       → toutes les suites
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGETS = ['tp1', 'tp2', 'tp3', 'tp4', 'tp5', 'tp6'];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

//   pnpm verify --only tp3 → verify/tp3 uniquement (utilisé par l'autograding)
const args = process.argv.slice(2).map((a) => a.toLowerCase());
const only = args.includes('--only');
const arg = args.find((a) => !a.startsWith('--'));
if (only && !arg) {
  console.error('Usage : pnpm verify --only tpN');
  process.exit(2);
}
let targets = TARGETS;
if (arg) {
  const index = TARGETS.indexOf(arg);
  if (index === -1) {
    console.error(`Cible inconnue : « ${arg} ». Cibles possibles : ${TARGETS.join(', ')}`);
    process.exit(2);
  }
  targets = only ? [arg] : TARGETS.slice(0, index + 1);
}

const files = targets.flatMap((target) => {
  const dir = join(root, 'verify', target);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.test.ts'))
    .sort()
    .map((f) => relative(root, join(dir, f)).replaceAll('\\', '/'));
});

if (files.length === 0) {
  console.error('Aucune suite de vérification trouvée.');
  process.exit(2);
}

const child = spawn(
  process.execPath,
  [
    '--test',
    '--test-concurrency=1',
    '--test-force-exit',
    '--test-reporter=./verify/reporter.ts',
    ...files,
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env, ARENA_VERIFY: '1' } },
);
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
