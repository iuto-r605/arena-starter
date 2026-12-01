/**
 * ============================================================================
 *  FAUX SERVEUR ARENA (mock) — CE N'EST PAS LA SOLUTION DU TP
 * ============================================================================
 *
 *  Ce fichier imite le contrat d'Arena (docs/contrat/openapi.yaml et
 *  docs/contrat/protocole-temps-reel.md) pour que vous puissiez essayer le
 *  client web et les bots AVANT d'avoir écrit votre propre serveur.
 *
 *  Il est volontairement naïf et tient dans un seul fichier :
 *   - tout est en mémoire (rien n'est conservé à l'arrêt) ;
 *   - l'appariement est immédiat, dans l'ordre d'arrivée, SANS tolérance d'Elo
 *     ni tick (votre moteur, lui, doit respecter docs/regles-metier.md) ;
 *   - l'« Elo » est approximatif : +16 / -16 par victoire / défaite, 0 pour un
 *     nul (ce n'est PAS la formule attendue) ;
 *   - le WebSocket est codé à la main sur node:http (aucune dépendance), sans
 *     compression ni gestion fine des erreurs ;
 *   - en mode --auth, les mots de passe sont stockés EN CLAIR et le « token »
 *     est une simple chaîne aléatoire (surtout ne faites pas ça : voir TD6).
 *
 *  Ne copiez pas ce code dans votre projet : son architecture (tout dans un
 *  fichier, état global, pas de validation sérieuse, pas de tests) est
 *  exactement ce qu'on vous demande de ne pas faire.
 *
 *  Usage :  node tools/mock-server.ts [--port 3000] [--auth] [--ready-check-ms 10000]
 * ============================================================================
 */
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------
// `pnpm bots -- --count 200` transmet le "--" tel quel : on l'ignore.
const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values: args } = parseArgs({
  args: argv,
  options: {
    port: { type: 'string', default: '3000' },
    auth: { type: 'boolean', default: false },
    'ready-check-ms': { type: 'string', default: '10000' },
    'penalty-ms': { type: 'string', default: '30000' },
  },
});
const PORT = Number(args.port);
const AUTH = args.auth === true;
const READY_CHECK_MS = Number(args['ready-check-ms']);
const PENALTY_MS = Number(args['penalty-ms']);

// ---------------------------------------------------------------------------
// Types (copie du contrat)
// ---------------------------------------------------------------------------
type Mode = '1v1' | '2v2';
type Score = 0 | 0.5 | 1;
type Result = 'win' | 'loss' | 'draw';
interface Player { id: string; name: string; elo: number; wins: number; losses: number; draws: number; disputes: number }
interface MatchRecord {
  id: string; mode: Mode; teamA: string[]; teamB: string[]; scoreA: Score | null;
  status: 'finished' | 'disputed'; playedAt: string; eloChanges: Record<string, { before: number; after: number }>;
}
interface QueueEntry { playerId: string; joinedAt: number }
interface LiveMatch {
  id: string; mode: Mode; teamA: string[]; teamB: string[];
  state: 'ready_check' | 'in_match';
  joinedAt: Map<string, number>;
  accepted: Set<string>;
  reports: Map<string, Result>;
  timer: NodeJS.Timeout | undefined;
  expiresAt: string;
}

// ---------------------------------------------------------------------------
// État global (oui, c'est naïf)
// ---------------------------------------------------------------------------
const players = new Map<string, Player>();
const playersByName = new Map<string, Player>();
const passwords = new Map<string, string>(); // EN CLAIR : à ne jamais faire
const tokens = new Map<string, string>(); // token -> playerId
const eloHistory = new Map<string, { at: string; elo: number }[]>();
const matches: MatchRecord[] = [];
const queues: Record<Mode, QueueEntry[]> = { '1v1': [], '2v2': [] };
const liveMatches = new Map<string, LiveMatch>();
const playerMatch = new Map<string, string>();
const penalties = new Map<string, number>();
const sockets = new Map<string, WsConn>();
const leaderboardStreams = new Set<ServerResponse>();
const queueStreams = new Set<ServerResponse>();
const loginAttempts = new Map<string, number[]>();
const queueActions = new Map<string, number[]>();

// ---------------------------------------------------------------------------
// Petits utilitaires HTTP
// ---------------------------------------------------------------------------
function corsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin ?? '';
  // On accepte toute origine localhost (le client est servi sur :8080).
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type, authorization',
      vary: 'Origin',
    };
  }
  return {};
}

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...corsHeaders(req) });
  res.end(JSON.stringify(body));
}

function sendError(req: IncomingMessage, res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(req, res, status, { error: { code, message } });
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw new Error('corps trop gros');
  }
  if (raw === '') return undefined;
  return JSON.parse(raw);
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

const NAME_RE = /^[a-zA-Z0-9_-]{2,20}$/;

function bearerPlayer(req: IncomingMessage): string | null {
  const h = req.headers.authorization ?? '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return null;
  return tokens.get(m[1]) ?? null;
}

// ---------------------------------------------------------------------------
// Joueurs / classement
// ---------------------------------------------------------------------------
function createPlayer(name: string): Player {
  const p: Player = { id: randomUUID(), name, elo: 1200, wins: 0, losses: 0, draws: 0, disputes: 0 };
  players.set(p.id, p);
  playersByName.set(name, p);
  eloHistory.set(p.id, [{ at: new Date().toISOString(), elo: 1200 }]);
  return p;
}

function sortedPlayers(): Player[] {
  return [...players.values()].sort((a, b) => b.elo - a.elo || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function leaderboardEntries(from: number, count: number) {
  return sortedPlayers().slice(from, from + count).map((p, i) => ({
    rank: from + i + 1, id: p.id, name: p.name, elo: p.elo, wins: p.wins, losses: p.losses, draws: p.draws,
  }));
}

function summary(id: string) {
  const p = players.get(id)!;
  return { id: p.id, name: p.name, elo: p.elo };
}

/** Elo VOLONTAIREMENT approximatif : ±16 fixe. Ce n'est pas computeTeamElo. */
function applyResult(teamA: string[], teamB: string[], scoreA: Score, at: string): Record<string, { before: number; after: number }> {
  const changes: Record<string, { before: number; after: number }> = {};
  const deltaA = scoreA === 1 ? 16 : scoreA === 0 ? -16 : 0;
  for (const [team, delta, s] of [[teamA, deltaA, scoreA], [teamB, -deltaA, 1 - scoreA]] as const) {
    for (const id of team) {
      const p = players.get(id)!;
      const before = p.elo;
      p.elo += delta;
      if (s === 1) p.wins++; else if (s === 0) p.losses++; else p.draws++;
      changes[id] = { before, after: p.elo };
      eloHistory.get(id)!.push({ at, elo: p.elo });
    }
  }
  return changes;
}

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------
function openSse(req: IncomingMessage, res: ServerResponse, set: Set<ServerResponse>): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    ...corsHeaders(req),
  });
  set.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => {
    clearInterval(ping);
    set.delete(res);
  });
}

function sseSend(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcastLeaderboard(): void {
  if (leaderboardStreams.size === 0) return;
  const top = leaderboardEntries(0, 20);
  for (const res of leaderboardStreams) sseSend(res, 'leaderboard', top);
}

function queueStats() {
  const now = Date.now();
  const stats = {} as Record<Mode, { waiting: number; avgWaitMs: number }>;
  for (const mode of ['1v1', '2v2'] as const) {
    const q = queues[mode];
    const avg = q.length === 0 ? 0 : q.reduce((s, e) => s + (now - e.joinedAt), 0) / q.length;
    stats[mode] = { waiting: q.length, avgWaitMs: Math.round(avg) };
  }
  return stats;
}

setInterval(() => {
  if (queueStreams.size === 0) return;
  const stats = queueStats();
  for (const res of queueStreams) sseSend(res, 'queue', stats);
}, 1000).unref();

// ---------------------------------------------------------------------------
// WebSocket écrit à la main (RFC 6455, version minimale)
// ---------------------------------------------------------------------------
interface WsConn {
  send(obj: unknown): void;
  close(code: number, reason?: string): void;
  onMessage: (text: string) => void;
  onClose: () => void;
  closed: boolean;
}

function acceptWebSocket(req: IncomingMessage, socket: Duplex): WsConn {
  const key = String(req.headers['sec-websocket-key'] ?? '');
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );

  const conn: WsConn = {
    closed: false,
    onMessage: () => {},
    onClose: () => {},
    send(obj) {
      if (conn.closed) return;
      socket.write(frame(0x1, Buffer.from(JSON.stringify(obj))));
    },
    close(code, reason = '') {
      if (conn.closed) return;
      const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
      payload.writeUInt16BE(code, 0);
      payload.write(reason, 2);
      socket.write(frame(0x8, payload));
      finish();
      socket.end();
    },
  };

  function finish(): void {
    if (conn.closed) return;
    conn.closed = true;
    conn.onClose();
  }

  let buf = Buffer.alloc(0);
  let fragments: Buffer[] = [];
  socket.on('data', (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0;
      const op = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      const mask = buf.subarray(off, off + maskLen);
      const payload = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      buf = buf.subarray(off + maskLen + len);

      if (op === 0x8) {
        // fermeture demandée par le client : on répond et on coupe
        if (!conn.closed) socket.write(frame(0x8, payload.subarray(0, 2)));
        finish();
        socket.end();
        return;
      }
      if (op === 0x9) { socket.write(frame(0xa, payload)); continue; }
      if (op === 0xa) continue;
      if (op === 0x1 || op === 0x0) {
        fragments.push(payload);
        if (fin) {
          const text = Buffer.concat(fragments).toString('utf8');
          fragments = [];
          conn.onMessage(text);
        }
      }
    }
  });
  socket.on('close', finish);
  socket.on('error', finish);
  return conn;
}

function frame(op: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x80 | op, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | op; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | op; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendTo(playerId: string, msg: unknown): void {
  sockets.get(playerId)?.send(msg);
}

// ---------------------------------------------------------------------------
// « Moteur » naïf
// ---------------------------------------------------------------------------
function playerState(id: string): 'idle' | 'queued' | 'ready_check' | 'in_match' | 'penalized' {
  const mid = playerMatch.get(id);
  if (mid) return liveMatches.get(mid)!.state;
  if (queues['1v1'].some((e) => e.playerId === id) || queues['2v2'].some((e) => e.playerId === id)) return 'queued';
  if ((penalties.get(id) ?? 0) > Date.now()) return 'penalized';
  return 'idle';
}

function removeFromQueue(id: string): Mode | null {
  for (const mode of ['1v1', '2v2'] as const) {
    const i = queues[mode].findIndex((e) => e.playerId === id);
    if (i >= 0) { queues[mode].splice(i, 1); return mode; }
  }
  return null;
}

function insertInQueue(mode: Mode, entry: QueueEntry): void {
  const q = queues[mode];
  let i = q.findIndex((e) => e.joinedAt > entry.joinedAt);
  if (i < 0) i = q.length;
  q.splice(i, 0, entry);
}

/** Appariement immédiat, premier arrivé premier servi, sans tolérance. */
function tryMatch(mode: Mode): void {
  const size = mode === '1v1' ? 2 : 4;
  const q = queues[mode];
  while (q.length >= size) {
    const entries = q.splice(0, size);
    let teamA: string[];
    let teamB: string[];
    if (mode === '1v1') {
      teamA = [entries[0].playerId];
      teamB = [entries[1].playerId];
    } else {
      const s = entries.map((e) => e.playerId).sort((x, y) => players.get(y)!.elo - players.get(x)!.elo);
      teamA = [s[0], s[3]];
      teamB = [s[1], s[2]];
    }
    const m: LiveMatch = {
      id: randomUUID(), mode, teamA, teamB, state: 'ready_check',
      joinedAt: new Map(entries.map((e) => [e.playerId, e.joinedAt])),
      accepted: new Set(), reports: new Map(), timer: undefined,
      expiresAt: new Date(Date.now() + READY_CHECK_MS).toISOString(),
    };
    liveMatches.set(m.id, m);
    m.timer = setTimeout(() => cancelMatch(m, [], [...m.teamA, ...m.teamB].filter((p) => !m.accepted.has(p))), READY_CHECK_MS);
    for (const id of [...teamA, ...teamB]) {
      playerMatch.set(id, m.id);
      sendTo(id, { type: 'queue:left', reason: 'matched' });
      sendTo(id, {
        type: 'match:found', matchId: m.id, mode,
        teamA: teamA.map(summary), teamB: teamB.map(summary),
        yourTeam: teamA.includes(id) ? 'A' : 'B', expiresAt: m.expiresAt,
      });
    }
  }
}

function cancelMatch(m: LiveMatch, declined: string[], timedOut: string[]): void {
  if (!liveMatches.has(m.id)) return;
  clearTimeout(m.timer);
  liveMatches.delete(m.id);
  const faulty = new Set([...declined, ...timedOut]);
  const reason = declined.length > 0 ? 'declined' : 'timeout';
  const penaltyUntil = Date.now() + PENALTY_MS;
  for (const id of [...m.teamA, ...m.teamB]) {
    playerMatch.delete(id);
    if (faulty.has(id)) {
      penalties.set(id, penaltyUntil);
      sendTo(id, { type: 'match:cancelled', matchId: m.id, reason, requeued: false, penaltyUntil: new Date(penaltyUntil).toISOString() });
    } else {
      // les non fautifs retournent en file avec leur ancienne date d'entrée
      insertInQueue(m.mode, { playerId: id, joinedAt: m.joinedAt.get(id)! });
      sendTo(id, { type: 'match:cancelled', matchId: m.id, reason, requeued: true });
    }
  }
  tryMatch(m.mode);
}

function scoreFromReport(m: LiveMatch, id: string, r: Result): Score {
  const inA = m.teamA.includes(id);
  if (r === 'draw') return 0.5;
  return (r === 'win') === inA ? 1 : 0;
}

function finishMatch(m: LiveMatch): void {
  liveMatches.delete(m.id);
  const all = [...m.teamA, ...m.teamB];
  for (const id of all) playerMatch.delete(id);
  const scores = new Set(all.map((id) => scoreFromReport(m, id, m.reports.get(id)!)));
  const playedAt = new Date().toISOString();
  if (scores.size === 1) {
    const scoreA = [...scores][0];
    const eloChanges = applyResult(m.teamA, m.teamB, scoreA, playedAt);
    matches.push({ id: m.id, mode: m.mode, teamA: m.teamA, teamB: m.teamB, scoreA, status: 'finished', playedAt, eloChanges });
    for (const id of all) {
      const mine = m.teamA.includes(id) ? scoreA : 1 - scoreA;
      const result: Result = mine === 1 ? 'win' : mine === 0 ? 'loss' : 'draw';
      sendTo(id, { type: 'match:finished', matchId: m.id, result, eloBefore: eloChanges[id].before, eloAfter: eloChanges[id].after });
    }
  } else {
    const eloChanges: Record<string, { before: number; after: number }> = {};
    for (const id of all) {
      const p = players.get(id)!;
      p.disputes++;
      eloChanges[id] = { before: p.elo, after: p.elo };
    }
    matches.push({ id: m.id, mode: m.mode, teamA: m.teamA, teamB: m.teamB, scoreA: null, status: 'disputed', playedAt, eloChanges });
    for (const id of all) sendTo(id, { type: 'match:disputed', matchId: m.id });
  }
  broadcastLeaderboard();
}

function wsError(conn: WsConn, code: string, message: string): void {
  conn.send({ type: 'error', code, message });
}

function rateLimited(id: string): boolean {
  const now = Date.now();
  const list = (queueActions.get(id) ?? []).filter((t) => now - t < 30000);
  list.push(now);
  queueActions.set(id, list);
  return list.length > 10;
}

function handleWsMessage(conn: WsConn, playerId: string, text: string): void {
  let msg: unknown;
  try { msg = JSON.parse(text); } catch { return wsError(conn, 'VALIDATION', 'Message JSON invalide'); }
  if (!isObject(msg) || typeof msg.type !== 'string') return wsError(conn, 'VALIDATION', 'Champ "type" manquant');

  switch (msg.type) {
    case 'queue:join': {
      if (msg.mode !== '1v1' && msg.mode !== '2v2') return wsError(conn, 'VALIDATION', 'mode doit valoir "1v1" ou "2v2"');
      if (rateLimited(playerId)) return wsError(conn, 'RATE_LIMITED', 'Trop de queue:join / queue:leave (10 par 30 s)');
      const st = playerState(playerId);
      if (st === 'queued') return wsError(conn, 'ALREADY_IN_QUEUE', 'Déjà en file');
      if (st === 'ready_check' || st === 'in_match') return wsError(conn, 'IN_MATCH', 'Déjà dans un match');
      if (st === 'penalized') return wsError(conn, 'PENALIZED', 'Pénalité de refus en cours');
      queues[msg.mode].push({ playerId, joinedAt: Date.now() });
      conn.send({ type: 'queue:joined', mode: msg.mode });
      tryMatch(msg.mode);
      return;
    }
    case 'queue:leave': {
      if (rateLimited(playerId)) return wsError(conn, 'RATE_LIMITED', 'Trop de queue:join / queue:leave (10 par 30 s)');
      if (removeFromQueue(playerId) === null) return wsError(conn, 'NOT_IN_QUEUE', "Vous n'êtes pas en file");
      conn.send({ type: 'queue:left', reason: 'left' });
      return;
    }
    case 'match:accept':
    case 'match:decline':
    case 'match:report': {
      if (typeof msg.matchId !== 'string') return wsError(conn, 'VALIDATION', 'matchId manquant');
      const m = liveMatches.get(msg.matchId);
      if (!m) return wsError(conn, 'MATCH_NOT_FOUND', 'Match introuvable');
      if (!m.teamA.includes(playerId) && !m.teamB.includes(playerId)) return wsError(conn, 'NOT_PARTICIPANT', 'Vous ne participez pas à ce match');
      if (msg.type === 'match:accept') {
        if (m.state !== 'ready_check') return;
        m.accepted.add(playerId);
        if (m.accepted.size === m.teamA.length + m.teamB.length) {
          clearTimeout(m.timer);
          m.state = 'in_match';
          for (const id of [...m.teamA, ...m.teamB]) sendTo(id, { type: 'match:started', matchId: m.id });
        }
      } else if (msg.type === 'match:decline') {
        if (m.state !== 'ready_check') return;
        cancelMatch(m, [playerId], []);
      } else {
        if (msg.result !== 'win' && msg.result !== 'loss' && msg.result !== 'draw') return wsError(conn, 'VALIDATION', 'result doit valoir win, loss ou draw');
        if (m.state !== 'in_match') return wsError(conn, 'MATCH_NOT_STARTED', "Le match n'a pas commencé");
        if (m.reports.has(playerId)) return wsError(conn, 'ALREADY_REPORTED', 'Résultat déjà déclaré');
        m.reports.set(playerId, msg.result);
        if (m.reports.size === m.teamA.length + m.teamB.length) finishMatch(m);
      }
      return;
    }
    default:
      return wsError(conn, 'VALIDATION', `Type de message inconnu : ${msg.type}`);
  }
}

function handleUpgrade(req: IncomingMessage, socket: Duplex): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== '/ws') { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
  const conn = acceptWebSocket(req, socket);

  let playerId: string | null;
  if (AUTH) {
    if (url.searchParams.has('playerId') || !url.searchParams.has('token')) return conn.close(4401, 'token requis');
    playerId = tokens.get(url.searchParams.get('token')!) ?? null;
    if (!playerId) return conn.close(4401, 'token invalide');
  } else {
    playerId = url.searchParams.get('playerId');
  }
  if (!playerId || !players.has(playerId)) return conn.close(4404, 'joueur inconnu');

  const id = playerId;
  sockets.get(id)?.close(4000, 'connexion remplacée');
  sockets.set(id, conn);
  conn.onMessage = (text) => handleWsMessage(conn, id, text);
  conn.onClose = () => {
    if (sockets.get(id) !== conn) return; // remplacée : rien à faire
    sockets.delete(id);
    removeFromQueue(id);
    const mid = playerMatch.get(id);
    const m = mid ? liveMatches.get(mid) : undefined;
    if (m && m.state === 'ready_check') cancelMatch(m, [id], []);
    // Naïf : un match en cours dont plus personne n'est connecté est abandonné sans résultat.
    if (m && m.state === 'in_match' && [...m.teamA, ...m.teamB].every((p) => !sockets.has(p))) {
      liveMatches.delete(m.id);
      for (const p of [...m.teamA, ...m.teamB]) playerMatch.delete(p);
    }
  };
  conn.send({ type: 'welcome', player: players.get(id) });
}

// ---------------------------------------------------------------------------
// Import CSV (lu ligne par ligne, Elo approximatif, matchs non stockés)
// ---------------------------------------------------------------------------
async function importCsv(req: IncomingMessage) {
  const start = Date.now();
  let imported = 0, invalid = 0, created = 0, lineNo = 0;
  const rl = createInterface({ input: req, crlfDelay: Infinity });
  for await (const line of rl) {
    lineNo++;
    if (lineNo === 1 && line.startsWith('playedAt')) continue;
    if (line.trim() === '') continue;
    const cols = line.split(',');
    const ok = cols.length === 5 && (cols[1] === '1v1' || cols[1] === '2v2') && !Number.isNaN(Date.parse(cols[0]))
      && ['0', '0.5', '1'].includes(cols[4]);
    const a = ok ? cols[2].split('|') : [];
    const b = ok ? cols[3].split('|') : [];
    const size = cols[1] === '1v1' ? 1 : 2;
    const names = [...a, ...b];
    if (!ok || a.length !== size || b.length !== size || !names.every((n) => NAME_RE.test(n)) || new Set(names).size !== names.length) {
      invalid++;
      continue;
    }
    const ids = names.map((n) => {
      let p = playersByName.get(n);
      if (!p) { p = createPlayer(n); created++; }
      return p.id;
    });
    applyResult(ids.slice(0, size), ids.slice(size), Number(cols[4]) as Score, cols[0]);
    imported++;
  }
  broadcastLeaderboard();
  return { imported, invalid, players: created, durationMs: Date.now() - start };
}

// ---------------------------------------------------------------------------
// Routes REST
// ---------------------------------------------------------------------------
async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;
  const method = req.method ?? 'GET';

  if (method === 'OPTIONS') { res.writeHead(204, corsHeaders(req)); res.end(); return; }

  if (method === 'GET' && path === '/health') return sendJson(req, res, 200, { status: 'ok' });

  if (method === 'POST' && path === '/players') {
    if (AUTH) return sendError(req, res, 404, 'NOT_FOUND', 'Route désactivée : utilisez /auth/register');
    const body = await readJson(req);
    if (!isObject(body) || typeof body.name !== 'string' || !NAME_RE.test(body.name)) {
      return sendError(req, res, 400, 'VALIDATION', 'name : 2 à 20 caractères parmi a-z A-Z 0-9 _ -');
    }
    if (playersByName.has(body.name)) return sendError(req, res, 409, 'CONFLICT', 'Ce nom est déjà pris');
    return sendJson(req, res, 201, createPlayer(body.name));
  }

  if (method === 'POST' && (path === '/auth/register' || path === '/auth/login')) {
    if (!AUTH) return sendError(req, res, 404, 'NOT_FOUND', 'Authentification désactivée (lancez le mock avec --auth)');
    const body = await readJson(req);
    if (!isObject(body) || typeof body.name !== 'string' || typeof body.password !== 'string') {
      return sendError(req, res, 400, 'VALIDATION', 'name et password sont requis');
    }
    if (path === '/auth/register') {
      if (!NAME_RE.test(body.name)) return sendError(req, res, 400, 'VALIDATION', 'name : 2 à 20 caractères parmi a-z A-Z 0-9 _ -');
      if (body.password.length < 8) return sendError(req, res, 400, 'VALIDATION', 'password : 8 caractères minimum');
      if (playersByName.has(body.name)) return sendError(req, res, 409, 'CONFLICT', 'Ce nom est déjà pris');
      const player = createPlayer(body.name);
      passwords.set(player.id, body.password);
      const token = randomBytes(24).toString('hex');
      tokens.set(token, player.id);
      return sendJson(req, res, 201, { player, token });
    }
    const ip = req.socket.remoteAddress ?? '?';
    const now = Date.now();
    const attempts = (loginAttempts.get(ip) ?? []).filter((t) => now - t < 60000);
    attempts.push(now);
    loginAttempts.set(ip, attempts);
    if (attempts.length > 5) return sendError(req, res, 429, 'RATE_LIMITED', 'Trop de tentatives, réessayez dans une minute');
    const p = playersByName.get(body.name);
    if (!p || passwords.get(p.id) !== body.password) return sendError(req, res, 401, 'UNAUTHORIZED', 'Identifiants invalides');
    const token = randomBytes(24).toString('hex');
    tokens.set(token, p.id);
    return sendJson(req, res, 200, { token });
  }

  let m: RegExpExecArray | null;
  if (method === 'GET' && (m = /^\/players\/([^/]+)(\/matches|\/elo-history)?$/.exec(path))) {
    const p = players.get(decodeURIComponent(m[1]));
    if (!p) return sendError(req, res, 404, 'NOT_FOUND', 'Joueur introuvable');
    if (m[2] === '/matches') {
      const list = matches.filter((x) => x.teamA.includes(p.id) || x.teamB.includes(p.id)).reverse();
      return sendJson(req, res, 200, list);
    }
    if (m[2] === '/elo-history') return sendJson(req, res, 200, eloHistory.get(p.id));
    return sendJson(req, res, 200, p);
  }

  if (method === 'GET' && path === '/leaderboard') {
    const page = Number(url.searchParams.get('page') ?? '1');
    const pageSize = Number(url.searchParams.get('pageSize') ?? '20');
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return sendError(req, res, 400, 'VALIDATION', 'page ≥ 1 et 1 ≤ pageSize ≤ 100');
    }
    return sendJson(req, res, 200, { items: leaderboardEntries((page - 1) * pageSize, pageSize), page, pageSize, total: players.size });
  }

  if (method === 'GET' && path === '/leaderboard.csv') {
    res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', ...corsHeaders(req) });
    res.write('rank,name,elo\n');
    sortedPlayers().forEach((p, i) => res.write(`${i + 1},${p.name},${p.elo}\n`));
    res.end();
    return;
  }

  if (method === 'POST' && path === '/matches') {
    if (AUTH && !bearerPlayer(req)) return sendError(req, res, 401, 'UNAUTHORIZED', 'En-tête Authorization: Bearer requis');
    const body = await readJson(req);
    if (!isObject(body) || (body.mode !== '1v1' && body.mode !== '2v2') || !Array.isArray(body.teamA) || !Array.isArray(body.teamB)
      || ![0, 0.5, 1].includes(body.scoreA as number)) {
      return sendError(req, res, 400, 'VALIDATION', 'Attendu : { mode, teamA, teamB, scoreA }');
    }
    const size = body.mode === '1v1' ? 1 : 2;
    const ids = [...body.teamA, ...body.teamB];
    if (body.teamA.length !== size || body.teamB.length !== size || !ids.every((x) => typeof x === 'string') || new Set(ids).size !== ids.length) {
      return sendError(req, res, 400, 'VALIDATION', `Équipes invalides pour le mode ${body.mode}`);
    }
    if (!ids.every((x) => players.has(x as string))) return sendError(req, res, 404, 'NOT_FOUND', 'Joueur introuvable');
    const playedAt = new Date().toISOString();
    const teamA = body.teamA as string[];
    const teamB = body.teamB as string[];
    const scoreA = body.scoreA as Score;
    const eloChanges = applyResult(teamA, teamB, scoreA, playedAt);
    const match: MatchRecord = { id: randomUUID(), mode: body.mode, teamA, teamB, scoreA, status: 'finished', playedAt, eloChanges };
    matches.push(match);
    broadcastLeaderboard();
    return sendJson(req, res, 201, { match });
  }

  if (method === 'POST' && path === '/admin/import') {
    if (AUTH && !bearerPlayer(req)) return sendError(req, res, 401, 'UNAUTHORIZED', 'En-tête Authorization: Bearer requis');
    return sendJson(req, res, 200, await importCsv(req));
  }

  if (method === 'GET' && path === '/events/leaderboard') {
    openSse(req, res, leaderboardStreams);
    sseSend(res, 'leaderboard', leaderboardEntries(0, 20));
    return;
  }
  if (method === 'GET' && path === '/events/queue') {
    openSse(req, res, queueStreams);
    sseSend(res, 'queue', queueStats());
    return;
  }

  sendError(req, res, 404, 'NOT_FOUND', `Route inconnue : ${method} ${path}`);
}

// ---------------------------------------------------------------------------
// Démarrage / arrêt
// ---------------------------------------------------------------------------
const server = http.createServer((req, res) => {
  handle(req, res).catch((err: unknown) => {
    if (err instanceof SyntaxError) return sendError(req, res, 400, 'VALIDATION', 'Corps JSON invalide');
    console.error('[mock] erreur :', err);
    if (!res.headersSent) sendError(req, res, 500, 'INTERNAL', 'Erreur interne du mock');
    else res.end();
  });
});
server.on('upgrade', (req, socket) => handleUpgrade(req, socket));

server.listen(PORT, () => {
  console.log(`[mock] Faux serveur Arena sur http://localhost:${PORT}  (auth : ${AUTH ? 'activée' : 'désactivée'})`);
  console.log('[mock] Ce n\'est PAS la solution : appariement immédiat sans tolérance, Elo ±16, tout en mémoire.');
});

function shutdown(): void {
  console.log('\n[mock] arrêt…');
  for (const conn of sockets.values()) conn.close(1001, 'arrêt du serveur');
  for (const res of [...leaderboardStreams, ...queueStreams]) res.end();
  for (const m of liveMatches.values()) clearTimeout(m.timer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
