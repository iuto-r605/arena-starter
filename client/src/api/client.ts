// Appels REST vers l'API Arena. Toutes les erreurs sont converties en ApiError.
import type { ApiErrorBody, LeaderboardEntry, Page, Player } from './types.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function isApiErrorBody(x: unknown): x is ApiErrorBody {
  return typeof x === 'object' && x !== null && 'error' in x
    && typeof (x as ApiErrorBody).error?.code === 'string';
}

export function createApi(baseUrl: string) {
  async function request<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;

    let res: Response;
    try {
      res = await fetch(baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'NETWORK', `Impossible de joindre l'API ${baseUrl}. Le serveur est-il lancé ? (et le CORS autorise-t-il ${location.origin} ?)`);
    }

    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new ApiError(res.status, 'INVALID_RESPONSE', `Réponse non JSON de ${method} ${path} (HTTP ${res.status})`);
      }
    }
    if (!res.ok) {
      if (isApiErrorBody(data)) throw new ApiError(res.status, data.error.code, data.error.message);
      throw new ApiError(res.status, 'HTTP_' + res.status, `${method} ${path} a répondu HTTP ${res.status}`);
    }
    return data as T;
  }

  return {
    createPlayer: (name: string) => request<Player>('POST', '/players', { name }),
    register: (name: string, password: string) =>
      request<{ player: Player; token: string }>('POST', '/auth/register', { name, password }),
    login: (name: string, password: string) =>
      request<{ token: string }>('POST', '/auth/login', { name, password }),
    getPlayer: (id: string) => request<Player>('GET', `/players/${encodeURIComponent(id)}`),
    getLeaderboard: (page = 1, pageSize = 20) =>
      request<Page<LeaderboardEntry>>('GET', `/leaderboard?page=${page}&pageSize=${pageSize}`),
  };
}

export type Api = ReturnType<typeof createApi>;
