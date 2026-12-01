// Identité du joueur, conservée dans sessionStorage : chaque onglet peut donc
// jouer avec un joueur différent (pratique pour tester à plusieurs).

export interface Session {
  /** Mode sans authentification (TP1–TP5) : connexion WS ?playerId=… */
  playerId?: string;
  /** Mode avec authentification (TP6) : connexion WS ?token=… */
  token?: string;
}

const KEY = 'arena.session';
const AUTH_KEY = 'arena.authMode';

export function loadSession(): Session {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : {};
  } catch {
    return {};
  }
}

export function saveSession(s: Session): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // stockage indisponible (navigation privée…) : la session ne survivra pas au rechargement
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* rien */
  }
}

/** Mémorise que l'API exige l'authentification (POST /players a répondu 404). */
export function loadAuthMode(): boolean {
  try {
    return sessionStorage.getItem(AUTH_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveAuthMode(on: boolean): void {
  try {
    sessionStorage.setItem(AUTH_KEY, on ? '1' : '0');
  } catch {
    /* rien */
  }
}
