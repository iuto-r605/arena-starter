// Clients WebSocket (WebSocket global de Node 24) et SSE (fetch) pour les vérifications.
import type { FastifyInstance } from 'fastify';
import { get as httpGet } from 'node:http';
import type { ClientRequest } from 'node:http';
import type { EventEmitter } from 'node:events';
import type { TestContext } from 'node:test';
import type { EngineLike } from './engine.ts';
import { VerifyError, makeApp, show } from './index.ts';
import type { AppOptionsLike } from './index.ts';

/** L'application décorée telle que l'énoncé l'impose (app.engine au TP4, app.bus). */
export type ArenaApp = FastifyInstance & { engine: EngineLike; bus: EventEmitter };

export interface Server {
  app: ArenaApp;
  http: string;
  ws: string;
}

/** Démarre l'application sur un port libre (fermée à la fin du test). */
export async function startServer(t: TestContext, options?: AppOptionsLike): Promise<Server> {
  const app = await makeApp(t, options);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { app: app as ArenaApp, http: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}` };
}

export class WsClient {
  readonly socket: WebSocket;
  readonly messages: any[] = [];
  readonly #consumed = new Set<number>();
  #listeners: (() => void)[] = [];
  closeEvent: { code: number; reason: string } | null = null;
  readonly opened: Promise<boolean>;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.opened = new Promise((resolve) => {
      this.socket.addEventListener('open', () => resolve(true));
      this.socket.addEventListener('error', () => resolve(false));
      this.socket.addEventListener('close', () => resolve(false));
    });
    this.socket.addEventListener('message', (event) => {
      try {
        this.messages.push(JSON.parse(String(event.data)));
      } catch {
        this.messages.push({ type: '__non_json__', raw: String(event.data) });
      }
      this.#notify();
    });
    this.socket.addEventListener('close', (event) => {
      this.closeEvent = { code: event.code, reason: event.reason };
      this.#notify();
    });
  }

  #notify(): void {
    for (const listener of this.#listeners.splice(0)) listener();
  }

  #changed(): Promise<void> {
    return new Promise((resolve) => this.#listeners.push(resolve));
  }

  send(message: unknown): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** Attend le prochain message (non encore consommé) du type donné. */
  async next(type: string, timeoutMs: number, attendu: string, indice?: string, predicate: (m: any) => boolean = () => true): Promise<any> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.messages.findIndex((m, i) => !this.#consumed.has(i) && m?.type === type && predicate(m));
      if (index !== -1) {
        this.#consumed.add(index);
        return this.messages[index];
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0 || this.closeEvent) {
        const received = this.messages.map((m) => m?.type).join(', ') || 'aucun';
        const closed = this.closeEvent ? ` ; connexion fermée (code ${this.closeEvent.code})` : '';
        throw new VerifyError(`${attendu} — message « ${type} » non reçu (messages reçus : ${received}${closed})`, indice);
      }
      await Promise.race([this.#changed(), new Promise((r) => setTimeout(r, remaining))]);
    }
  }

  /** Vérifie qu'aucun message de ce type n'arrive pendant `ms`. */
  async none(type: string, ms: number): Promise<any | undefined> {
    await new Promise((r) => setTimeout(r, ms));
    return this.messages.find((m, i) => !this.#consumed.has(i) && m?.type === type);
  }

  async waitClose(timeoutMs: number): Promise<{ code: number; reason: string } | null> {
    const deadline = Date.now() + timeoutMs;
    while (!this.closeEvent && Date.now() < deadline) {
      await Promise.race([this.#changed(), new Promise((r) => setTimeout(r, deadline - Date.now()))]);
    }
    return this.closeEvent;
  }

  close(): void {
    try {
      this.socket.close();
    } catch {
      // déjà fermée
    }
  }
}

/** Ouvre une connexion WebSocket (fermée à la fin du test). */
export async function connectWs(t: TestContext, url: string): Promise<WsClient> {
  const client = new WsClient(url);
  t.after(() => client.close());
  await Promise.race([client.opened, new Promise((r) => setTimeout(r, 3000))]);
  return client;
}

/** Connexion d'un joueur et attente du message welcome. */
export async function connectPlayer(t: TestContext, server: Server, query: string): Promise<WsClient> {
  const client = await connectWs(t, `${server.ws}/ws?${query}`);
  const welcome = await client.next('welcome', 3000, `à la connexion sur /ws?${query}, le serveur envoie { type: 'welcome', player }`, 'route GET /ws avec { websocket: true } ; identifiez le joueur puis envoyez welcome.');
  if (!welcome.player?.id) throw new VerifyError(`welcome contient le joueur (obtenu : ${show(welcome)})`);
  return client;
}

export interface SseEvent {
  event: string;
  data: any;
}

export class SseClient {
  readonly events: SseEvent[] = [];
  headers: Record<string, string | string[] | undefined> = {};
  status = 0;
  ended = false;
  #request: ClientRequest | null = null;
  #consumed = new Set<number>();
  #listeners: (() => void)[] = [];

  /** Ouvre le flux avec node:http : close() détruit la socket immédiatement (déconnexion franche). */
  open(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = httpGet(url, { headers: { origin: 'http://localhost:8080', accept: 'text/event-stream' } }, (response) => {
        this.status = response.statusCode ?? 0;
        this.headers = response.headers;
        response.setEncoding('utf8');
        let buffer = '';
        response.on('data', (chunk: string) => {
          buffer += chunk.replaceAll('\r\n', '\n');
          let index: number;
          while ((index = buffer.indexOf('\n\n')) !== -1) {
            this.#parse(buffer.slice(0, index));
            buffer = buffer.slice(index + 2);
          }
        });
        const end = (): void => {
          this.ended = true;
          this.#notify();
        };
        response.on('end', end);
        response.on('close', end);
        resolve();
      });
      request.on('error', (error) => {
        this.ended = true;
        this.#notify();
        reject(error);
      });
      this.#request = request;
    });
  }

  header(name: string): string | undefined {
    const value = this.headers[name.toLowerCase()];
    return Array.isArray(value) ? value.join(', ') : value;
  }

  #parse(block: string): void {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (data.length === 0) return; // commentaire (« : ping »)
    let parsed: unknown = data.join('\n');
    try {
      parsed = JSON.parse(parsed as string);
    } catch {
      // donnée non JSON : gardée telle quelle
    }
    this.events.push({ event, data: parsed });
    this.#notify();
  }

  #notify(): void {
    for (const l of this.#listeners.splice(0)) l();
  }

  async next(event: string, timeoutMs: number, attendu: string, indice?: string, predicate: (d: any) => boolean = () => true): Promise<any> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.events.findIndex((e, i) => !this.#consumed.has(i) && e.event === event && predicate(e.data));
      if (index !== -1) {
        this.#consumed.add(index);
        return this.events[index].data;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0 || this.ended) {
        throw new VerifyError(`${attendu} — événement SSE « ${event} » non reçu (reçus : ${this.events.map((e) => e.event).join(', ') || 'aucun'})`, indice);
      }
      await Promise.race([new Promise<void>((r) => this.#listeners.push(r)), new Promise((r) => setTimeout(r, remaining))]);
    }
  }

  close(): void {
    this.#request?.destroy();
  }
}

export async function openSseClient(t: TestContext, url: string): Promise<SseClient> {
  const client = new SseClient();
  t.after(() => client.close());
  await client.open(url);
  return client;
}

/** Nombre de timers actifs (setTimeout / setInterval) du process. */
export function activeTimers(): number {
  return process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
}
