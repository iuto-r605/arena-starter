// Outils communs aux suites de vérification. Ils ne contiennent aucune solution :
// ils chargent vos modules, appellent vos routes et formulent les messages d'échec.
import { isDeepStrictEqual } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import type { TestContext } from 'node:test';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Erreur d'assertion dont le message suit le format « Attendu : … / Indice : … ». */
export class VerifyError extends Error {
  constructor(attendu: string, indice?: string) {
    super(`Attendu : ${attendu}${indice ? `\nIndice : ${indice}` : ''}`);
    this.name = 'VerifyError';
  }
}

export function check(condition: unknown, attendu: string, indice?: string): asserts condition {
  if (!condition) throw new VerifyError(attendu, indice);
}

export function show(value: unknown): string {
  if (value === undefined) return 'undefined';
  const text = JSON.stringify(value);
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

export function checkEqual(actual: unknown, expected: unknown, attendu: string, indice?: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new VerifyError(`${attendu} — attendu ${show(expected)}, obtenu ${show(actual)}`, indice);
  }
}

/** Charge un module de src/ ; un échec de chargement devient un message lisible. */
export async function importSrc<T = Record<string, unknown>>(relativePath: string): Promise<T> {
  const url = pathToFileURL(join(ROOT, 'src', relativePath)).href;
  try {
    return (await import(url)) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
    throw new VerifyError(
      `le module src/${relativePath} doit pouvoir être chargé (erreur : ${message})`,
      'vérifiez le chemin du fichier, ses exports, les extensions .ts des imports et la syntaxe (pas d’enum, pas de parameter properties).',
    );
  }
}

/** Récupère une fonction/classe exportée, avec un message clair si elle manque. */
export async function importExport<T>(relativePath: string, name: string): Promise<T> {
  const mod = await importSrc(relativePath);
  check(name in mod && mod[name] !== undefined, `src/${relativePath} exporte « ${name} »`, `ajoutez \`export\` devant la déclaration de ${name}.`);
  return mod[name] as T;
}

export interface AppOptionsLike {
  db?: unknown;
  auth?: { jwtSecret: string };
  engine?: Record<string, number>;
}

/** Construit l'application via buildApp() et la ferme à la fin du test. */
export async function makeApp(t: TestContext, options?: AppOptionsLike): Promise<FastifyInstance> {
  const buildApp = await importExport<(o?: AppOptionsLike) => FastifyInstance>('app.ts', 'buildApp');
  const app = buildApp(options);
  check(app && typeof app.inject === 'function', 'buildApp() renvoie une instance Fastify', 'buildApp ne doit pas appeler listen() et doit renvoyer l’instance.');
  t.after(() => closeQuietly(app));
  await app.ready();
  return app;
}

export async function closeQuietly(app: FastifyInstance): Promise<void> {
  await Promise.race([app.close().catch(() => undefined), new Promise((r) => setTimeout(r, 2000).unref())]);
}

export interface CallResult<T = any> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
  text: string;
}

/** Appel HTTP via app.inject. Un handler qui lève TODO(…) est signalé comme « pas encore implémenté ». */
export async function call<T = any>(
  app: FastifyInstance,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<CallResult<T>> {
  const response = await app.inject({ method, url, payload: payload as never, headers });
  let body: any = undefined;
  try {
    body = response.body ? JSON.parse(response.body) : undefined;
  } catch {
    body = undefined;
  }
  const message: unknown = body?.error?.message ?? body?.message;
  if (response.statusCode >= 500 && typeof message === 'string' && message.startsWith('TODO(')) {
    throw new Error(message);
  }
  return { status: response.statusCode, body, headers: response.headers, text: response.body };
}

let counter = 0;
/** Nom de joueur unique et valide (2–20 caractères, [a-zA-Z0-9_-]). */
export function uniqueName(prefix = 'p'): string {
  counter += 1;
  return `${prefix}${counter}_${Math.random().toString(36).slice(2, 6)}`.slice(0, 20);
}

export interface PlayerLike {
  id: string;
  name: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  disputes: number;
}

/** Crée un joueur via POST /players (mode sans authentification). */
export async function createPlayer(app: FastifyInstance, name = uniqueName()): Promise<PlayerLike> {
  const res = await call<PlayerLike>(app, 'POST', '/players', { name });
  check(
    res.status === 201 && typeof res.body?.id === 'string',
    `POST /players {name} répond 201 avec le joueur créé (obtenu : ${res.status} ${show(res.body)})`,
    'cette route est nécessaire à la plupart des vérifications : commencez par elle.',
  );
  return res.body;
}

export function errorCode(body: unknown): unknown {
  return (body as { error?: { code?: unknown } } | undefined)?.error?.code;
}

/** Vérifie le format d'erreur unique { error: { code, message } }. */
export function checkError(res: CallResult, status: number, code: string, what: string, indice?: string): void {
  check(
    res.status === status && errorCode(res.body) === code && typeof res.body?.error?.message === 'string',
    `${what} → ${status} { error: { code: '${code}', message } } (obtenu : ${res.status} ${show(res.body)})`,
    indice ?? 'toutes les erreurs passent par le gestionnaire d’erreurs (setErrorHandler) au format unique.',
  );
}

/** Attend une condition (polling court), utile pour les effets asynchrones. */
export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs: number, what: string, indice?: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new VerifyError(what, indice);
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
