/**
 * Simulateur de bots Arena.
 *
 *   node tools/bots.ts --count 200 [--api http://localhost:3000] [--auth]
 *        [--cheaters 0.02] [--decline 0.05] [--duration 120] [--prefix bk3f] [--seed 1]
 *
 * Chaque bot :
 *  - est créé via POST /players (ou POST /auth/register avec --auth ; si le nom
 *    existe déjà, POST /auth/login) ;
 *  - possède un NIVEAU CACHÉ ~ N(1500, 300) que le serveur ne connaît pas ;
 *  - se connecte en WebSocket (/ws?playerId=… ou /ws?token=…) ;
 *  - entre en file 1v1 ou 2v2 (au hasard), accepte les matchs (sauf avec la
 *    probabilité --decline, où il refuse) ;
 *  - « joue » 1 à 3 s puis déclare le résultat. L'issue est tirée UNE SEULE
 *    FOIS PAR MATCH à partir des niveaux cachés, et partagée par tous les bots
 *    du match (ils déclarent donc des résultats cohérents) ;
 *  - un tricheur (proportion --cheaters) déclare toujours « win » : ses matchs
 *    face à des bots honnêtes deviennent contestés ;
 *  - se remet en file après une courte pause (1 à 3 s, pour rester sous la
 *    limite de 10 queue:join / 30 s du TP6).
 *
 * Toutes les 5 s, un tableau de statistiques est affiché, dont la corrélation
 * de Spearman entre niveau caché et Elo (lue via GET /leaderboard) : elle doit
 * monter vers 1 si votre Elo et votre appariement fonctionnent.
 *
 * Ctrl+C (ou la fin de --duration) arrête proprement les bots.
 */
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';

// `pnpm bots -- --count 200` transmet le "--" tel quel : on l'ignore.
const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values } = parseArgs({
  args: argv,
  options: {
    count: { type: 'string', default: '20' },
    api: { type: 'string', default: 'http://localhost:3000' },
    auth: { type: 'boolean', default: false },
    cheaters: { type: 'string', default: '0' },
    decline: { type: 'string', default: '0' },
    duration: { type: 'string', default: '0' },
    prefix: { type: 'string' },
    seed: { type: 'string' },
    password: { type: 'string', default: 'bot-password' },
  },
});

const COUNT = Number(values.count);
const API = values.api!.replace(/\/+$/, '');
const WS_BASE = API.replace(/^http/, 'ws');
const AUTH = values.auth === true;
const CHEATERS = Number(values.cheaters);
const DECLINE = Number(values.decline);
const DURATION_S = Number(values.duration);
const PASSWORD = values.password!;

if (!Number.isInteger(COUNT) || COUNT < 1 || !(CHEATERS >= 0 && CHEATERS <= 1) || !(DECLINE >= 0 && DECLINE <= 1) || !(DURATION_S >= 0)) {
  console.error('Usage : node tools/bots.ts --count N [--api URL] [--auth] [--cheaters 0.02] [--decline 0.05] [--duration 120]');
  process.exit(1);
}

// --- Aléatoire (graine optionnelle pour rejouer une même population) --------
function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = values.seed !== undefined ? mulberry32(Number(values.seed)) : Math.random;
const between = (min: number, max: number): number => min + rand() * (max - min);
function gaussian(mean: number, sd: number): number {
  const u = 1 - rand();
  const v = rand();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Préfixe aléatoire pour pouvoir relancer les bots sans conflit de noms (409).
const PREFIX = values.prefix ?? 'b' + Math.random().toString(36).slice(2, 6);

// --- Types du contrat -------------------------------------------------------
type Mode = '1v1' | '2v2';
type Result = 'win' | 'loss' | 'draw';
interface PlayerSummary { id: string; name: string; elo: number }
type ServerMessage =
  | { type: 'welcome'; player: PlayerSummary }
  | { type: 'queue:joined'; mode: Mode }
  | { type: 'queue:left'; reason: string }
  | { type: 'match:found'; matchId: string; mode: Mode; teamA: PlayerSummary[]; teamB: PlayerSummary[]; yourTeam: 'A' | 'B'; expiresAt: string }
  | { type: 'match:started'; matchId: string }
  | { type: 'match:cancelled'; matchId: string; reason: string; requeued: boolean; penaltyUntil?: string }
  | { type: 'match:finished'; matchId: string; result: Result; eloBefore: number; eloAfter: number }
  | { type: 'match:disputed'; matchId: string }
  | { type: 'error'; code: string; message: string };

type BotState = 'offline' | 'idle' | 'queued' | 'ready_check' | 'in_match' | 'stopped';

interface Bot {
  name: string;
  level: number;
  cheater: boolean;
  id: string;
  token: string;
  ws: WebSocket | null;
  state: BotState;
  queuedAt: number;
  matchId: string | null;
  yourTeam: 'A' | 'B';
  timer: NodeJS.Timeout | null;
  reconnectDelay: number;
}

// --- Statistiques -----------------------------------------------------------
const stats = {
  finished: new Set<string>(),
  disputed: new Set<string>(),
  cancelled: new Set<string>(),
  waitTotalMs: 0,
  waitCount: 0,
  errors: new Map<string, number>(),
};
let lastFinished = 0;
let lastErrorLog = 0;

function logError(context: string, err: unknown): void {
  const key = context;
  stats.errors.set(key, (stats.errors.get(key) ?? 0) + 1);
  // Pas plus d'un log d'erreur par seconde pour ne pas noyer la console.
  const now = Date.now();
  if (now - lastErrorLog > 1000) {
    lastErrorLog = now;
    console.warn(`[bots] ${context} : ${err instanceof Error ? err.message : String(err)}`);
  }
}

// --- Issue partagée par match ----------------------------------------------
/** Tirée une seule fois par match (par le premier bot qui le voit). */
const outcomes = new Map<string, { scoreA: 0 | 0.5 | 1; playMs: number }>();
const botsById = new Map<string, Bot>();

function outcomeFor(matchId: string, teamA: PlayerSummary[], teamB: PlayerSummary[]) {
  let o = outcomes.get(matchId);
  if (!o) {
    // Niveau caché pour nos bots ; pour un humain, on prend son Elo.
    const level = (p: PlayerSummary): number => botsById.get(p.id)?.level ?? p.elo;
    const avg = (t: PlayerSummary[]): number => t.reduce((s, p) => s + level(p), 0) / t.length;
    const pA = 1 / (1 + 10 ** ((avg(teamB) - avg(teamA)) / 400));
    const scoreA = rand() < 0.08 ? 0.5 : rand() < pA ? 1 : 0;
    o = { scoreA, playMs: between(1000, 3000) };
    outcomes.set(matchId, o);
    setTimeout(() => outcomes.delete(matchId), 60000).unref();
  }
  return o;
}

// --- HTTP --------------------------------------------------------------------
async function api(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const res = await fetch(API + path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

function describe(res: { status: number; data: any }): string {
  return `HTTP ${res.status} ${res.data?.error?.code ?? ''} ${res.data?.error?.message ?? ''}`.trim();
}

async function createBot(i: number): Promise<Bot> {
  const name = `${PREFIX}-${String(i + 1).padStart(4, '0')}`;
  const bot: Bot = {
    name, level: gaussian(1500, 300), cheater: rand() < CHEATERS, id: '', token: '', ws: null,
    state: 'offline', queuedAt: 0, matchId: null, yourTeam: 'A', timer: null, reconnectDelay: 1000,
  };
  if (!AUTH) {
    const res = await api('POST', '/players', { name });
    if (res.status === 404) throw new Error('POST /players répond 404 : le serveur exige-t-il l\'authentification ? Relancez avec --auth.');
    if (res.status !== 201 || typeof res.data?.id !== 'string') throw new Error(`création de ${name} : ${describe(res)}`);
    bot.id = res.data.id;
  } else {
    let res = await api('POST', '/auth/register', { name, password: PASSWORD });
    if (res.status === 201 && typeof res.data?.token === 'string') {
      bot.token = res.data.token;
      bot.id = res.data.player?.id ?? '';
    } else if (res.status === 409) {
      res = await api('POST', '/auth/login', { name, password: PASSWORD });
      // Le login est limité à 5 tentatives / minute / IP : on patiente puis on réessaie.
      for (let attempt = 0; res.status === 429 && attempt < 10; attempt++) {
        if (attempt === 0) console.warn(`[bots] ${name} : login limité (429), nouvelle tentative toutes les 15 s…`);
        await sleep(15000);
        res = await api('POST', '/auth/login', { name, password: PASSWORD });
      }
      if (res.status !== 200 || typeof res.data?.token !== 'string') throw new Error(`login de ${name} : ${describe(res)}`);
      bot.token = res.data.token; // l'id arrivera avec le message welcome
    } else {
      throw new Error(`inscription de ${name} : ${describe(res)}`);
    }
  }
  if (bot.id) botsById.set(bot.id, bot);
  return bot;
}

// --- Cycle de vie d'un bot ---------------------------------------------------
let stopping = false;

function send(bot: Bot, msg: unknown): void {
  if (bot.ws && bot.ws.readyState === WebSocket.OPEN) bot.ws.send(JSON.stringify(msg));
}

function schedule(bot: Bot, ms: number, fn: () => void): void {
  if (bot.timer) clearTimeout(bot.timer);
  bot.timer = setTimeout(() => {
    bot.timer = null;
    if (!stopping) fn();
  }, ms);
}

function joinQueue(bot: Bot): void {
  if (bot.state !== 'idle') return;
  send(bot, { type: 'queue:join', mode: rand() < 0.5 ? '1v1' : '2v2' });
}

function connect(bot: Bot): void {
  if (stopping) return;
  const qs = AUTH ? `token=${encodeURIComponent(bot.token)}` : `playerId=${encodeURIComponent(bot.id)}`;
  const ws = new WebSocket(`${WS_BASE}/ws?${qs}`);
  bot.ws = ws;

  ws.addEventListener('message', (ev) => {
    let msg: ServerMessage;
    try { msg = JSON.parse(String(ev.data)); } catch (err) { return logError('message WS non JSON', err); }
    try { onMessage(bot, msg); } catch (err) { logError('traitement message', err); }
  });
  ws.addEventListener('error', () => { /* l'événement close suit toujours */ });
  ws.addEventListener('close', (ev) => {
    if (bot.ws !== ws) return;
    bot.ws = null;
    if (bot.timer) clearTimeout(bot.timer);
    bot.state = 'offline';
    bot.matchId = null;
    if (stopping) return;
    if (ev.code === 4000 || ev.code === 4401 || ev.code === 4404) {
      logError(`WS fermé ${ev.code}`, new Error(`${bot.name} : ${ev.reason || 'connexion refusée'} (pas de reconnexion)`));
      bot.state = 'stopped';
      return;
    }
    // Reconnexion avec attente croissante (serveur redémarré, coupure…).
    const delay = bot.reconnectDelay;
    bot.reconnectDelay = Math.min(bot.reconnectDelay * 2, 10000);
    setTimeout(() => connect(bot), delay + between(0, 500));
  });
}

function onMessage(bot: Bot, msg: ServerMessage): void {
  switch (msg.type) {
    case 'welcome':
      bot.reconnectDelay = 1000;
      if (!bot.id) { bot.id = msg.player.id; botsById.set(bot.id, bot); }
      bot.state = 'idle';
      schedule(bot, between(0, 1000), () => joinQueue(bot));
      break;
    case 'queue:joined':
      bot.state = 'queued';
      bot.queuedAt = Date.now();
      break;
    case 'queue:left':
      if (msg.reason !== 'matched') {
        bot.state = 'idle';
        schedule(bot, between(1000, 3000), () => joinQueue(bot));
      }
      break;
    case 'match:found': {
      if (bot.queuedAt) {
        stats.waitTotalMs += Date.now() - bot.queuedAt;
        stats.waitCount++;
      }
      bot.state = 'ready_check';
      bot.matchId = msg.matchId;
      bot.yourTeam = msg.yourTeam;
      outcomeFor(msg.matchId, msg.teamA, msg.teamB);
      const decline = rand() < DECLINE;
      schedule(bot, between(100, 800), () => send(bot, { type: decline ? 'match:decline' : 'match:accept', matchId: msg.matchId }));
      break;
    }
    case 'match:started': {
      bot.state = 'in_match';
      const o = outcomes.get(msg.matchId) ?? { scoreA: 0.5 as const, playMs: 2000 };
      const myScore = bot.yourTeam === 'A' ? o.scoreA : 1 - o.scoreA;
      const honest: Result = myScore === 1 ? 'win' : myScore === 0 ? 'loss' : 'draw';
      const result: Result = bot.cheater ? 'win' : honest;
      schedule(bot, o.playMs, () => send(bot, { type: 'match:report', matchId: msg.matchId, result }));
      break;
    }
    case 'match:cancelled':
      stats.cancelled.add(msg.matchId);
      bot.matchId = null;
      if (bot.timer) { clearTimeout(bot.timer); bot.timer = null; } // un accept programmé n'a plus lieu d'être
      if (msg.requeued) {
        bot.state = 'queued'; // de retour en file, avec son ancienne date d'entrée
      } else {
        bot.state = 'idle';
        const until = msg.penaltyUntil ? Date.parse(msg.penaltyUntil) - Date.now() : 0;
        schedule(bot, Math.max(0, until) + between(500, 2000), () => joinQueue(bot));
      }
      break;
    case 'match:finished':
    case 'match:disputed':
      (msg.type === 'match:finished' ? stats.finished : stats.disputed).add(msg.matchId);
      bot.state = 'idle';
      bot.matchId = null;
      bot.queuedAt = 0;
      schedule(bot, between(1000, 3000), () => joinQueue(bot));
      break;
    case 'error':
      logError(`erreur ${msg.code}`, new Error(`${bot.name} : ${msg.message}`));
      if (msg.code === 'ALREADY_IN_QUEUE') bot.state = 'queued';
      else if (bot.state === 'idle') schedule(bot, 5000, () => joinQueue(bot)); // RATE_LIMITED, PENALIZED…
      break;
    default:
      break;
  }
}

// --- Corrélation de Spearman -------------------------------------------------
function ranks(xs: number[]): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avgRank = (i + j) / 2 + 1; // rang moyen en cas d'égalité
    for (let k = i; k <= j; k++) r[idx[k][1]] = avgRank;
    i = j + 1;
  }
  return r;
}

function spearman(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 3) return NaN;
  const rx = ranks(xs);
  const ry = ranks(ys);
  const mx = rx.reduce((s, v) => s + v, 0) / n;
  const my = ry.reduce((s, v) => s + v, 0) / n;
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) {
    cov += (rx[i] - mx) * (ry[i] - my);
    vx += (rx[i] - mx) ** 2;
    vy += (ry[i] - my) ** 2;
  }
  return vx === 0 || vy === 0 ? NaN : cov / Math.sqrt(vx * vy);
}

/** Lit tout le classement (pages de 100) et garde l'Elo de nos bots. */
async function fetchElos(): Promise<Map<string, number>> {
  const elos = new Map<string, number>();
  for (let page = 1; page <= 1000; page++) {
    const res = await api('GET', `/leaderboard?page=${page}&pageSize=100`);
    if (res.status !== 200 || !Array.isArray(res.data?.items)) throw new Error(`GET /leaderboard : ${describe(res)}`);
    for (const e of res.data.items) if (botsById.has(e.id)) elos.set(e.id, e.elo);
    if (res.data.items.length < 100 || page * 100 >= res.data.total || elos.size === botsById.size) break;
  }
  return elos;
}

// --- Affichage ---------------------------------------------------------------
const t0 = Date.now();

async function printStats(bots: Bot[]): Promise<void> {
  const count = (s: BotState): number => bots.filter((b) => b.state === s).length;
  let rho = NaN;
  let n = 0;
  try {
    const elos = await fetchElos();
    const pairs = bots.filter((b) => elos.has(b.id));
    n = pairs.length;
    rho = spearman(pairs.map((b) => b.level), pairs.map((b) => elos.get(b.id)!));
  } catch (err) {
    logError('lecture du classement', err);
  }
  const finished = stats.finished.size;
  const elapsed = Math.round((Date.now() - t0) / 1000);
  const rows: [string, string][] = [
    ['Temps écoulé', `${elapsed} s`],
    ['Bots connectés', `${bots.filter((b) => b.ws?.readyState === WebSocket.OPEN).length} / ${bots.length}`],
    ['En file', String(count('queued'))],
    ['En ready check / en match', `${count('ready_check')} / ${count('in_match')}`],
    ['Matchs terminés', `${finished} (+${finished - lastFinished} en 5 s)`],
    ['Matchs contestés', String(stats.disputed.size)],
    ['Matchs annulés', String(stats.cancelled.size)],
    ['Attente moyenne en file', stats.waitCount ? `${(stats.waitTotalMs / stats.waitCount / 1000).toFixed(2)} s` : '-'],
    ['Spearman niveau caché / Elo', Number.isNaN(rho) ? `- (n=${n})` : `${rho.toFixed(3)} (n=${n})`],
  ];
  const errs = [...stats.errors.entries()].map(([k, v]) => `${k}×${v}`).join(', ');
  if (errs) rows.push(['Erreurs', errs]);
  lastFinished = finished;
  const w = Math.max(...rows.map((r) => r[0].length));
  console.log('\n' + rows.map(([k, v]) => `  ${k.padEnd(w)} │ ${v}`).join('\n'));
}

// --- Main -------------------------------------------------------------------
async function main(): Promise<void> {
  console.log(`[bots] ${COUNT} bots (préfixe ${PREFIX}) → ${API}${AUTH ? ' (auth)' : ''}  tricheurs ${CHEATERS * 100} %, refus ${DECLINE * 100} %`);
  const bots: Bot[] = [];
  // Création par lots de 20 requêtes en parallèle.
  for (let i = 0; i < COUNT; i += 20) {
    const batch = await Promise.allSettled(Array.from({ length: Math.min(20, COUNT - i) }, (_, k) => createBot(i + k)));
    for (const r of batch) {
      if (r.status === 'fulfilled') bots.push(r.value);
      else logError('création', r.reason);
    }
    if (bots.length === 0 && i === 0) {
      const reason = batch[0].status === 'rejected' ? batch[0].reason : null;
      console.error(`[bots] Impossible de créer le moindre bot : ${reason instanceof Error ? (reason.cause instanceof Error ? reason.cause.message : reason.message) : reason}`);
      console.error(`[bots] Le serveur tourne-t-il sur ${API} ?`);
      process.exit(1);
    }
  }
  console.log(`[bots] ${bots.length} bots créés (dont ${bots.filter((b) => b.cheater).length} tricheurs), connexion WebSocket…`);
  for (const bot of bots) connect(bot);

  const statsTimer = setInterval(() => { printStats(bots).catch((err) => logError('stats', err)); }, 5000);

  const stop = async (why: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    console.log(`\n[bots] arrêt (${why})…`);
    clearInterval(statsTimer);
    for (const b of bots) {
      if (b.timer) clearTimeout(b.timer);
      if (b.state === 'queued') send(b, { type: 'queue:leave' });
      // Un bot en plein match déclare tout de suite, pour ne pas laisser le match en suspens.
      if (b.state === 'in_match' && b.matchId) {
        const o = outcomes.get(b.matchId);
        const mine = o ? (b.yourTeam === 'A' ? o.scoreA : 1 - o.scoreA) : 0.5;
        const result: Result = b.cheater ? 'win' : mine === 1 ? 'win' : mine === 0 ? 'loss' : 'draw';
        send(b, { type: 'match:report', matchId: b.matchId, result });
      }
    }
    await sleep(500);
    for (const b of bots) b.ws?.close(1000, 'arrêt des bots');
    await printStats(bots).catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => { void stop('Ctrl+C'); });
  process.on('SIGTERM', () => { void stop('SIGTERM'); });
  if (DURATION_S > 0) setTimeout(() => { void stop(`--duration ${DURATION_S} s écoulée`); }, DURATION_S * 1000);
}

main().catch((err: unknown) => {
  console.error('[bots] erreur fatale :', err);
  process.exit(1);
});
