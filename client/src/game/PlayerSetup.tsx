import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError } from '../api/client.ts';
import type { Api } from '../api/client.ts';
import { describeError } from '../api/messages.ts';
import type { LeaderboardEntry } from '../api/types.ts';
import { loadAuthMode, saveAuthMode } from './session.ts';
import type { Session } from './session.ts';

interface Props {
  api: Api;
  onReady: (session: Session) => void;
  initialError?: string | null;
}

function message(err: unknown): string {
  if (err instanceof ApiError) return err.status === 0 ? err.message : describeError(err.code, err.message);
  return err instanceof Error ? err.message : String(err);
}

/**
 * Choix du joueur.
 * - Sans authentification : créer un joueur (POST /players) ou reprendre un joueur du classement.
 * - Si POST /players répond 404, l'API exige l'authentification (TP6) : formulaire inscription / connexion.
 */
export function PlayerSetup({ api, onReady, initialError = null }: Props) {
  const [authMode, setAuthMode] = useState(loadAuthMode);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [manualId, setManualId] = useState('');
  const [error, setError] = useState<string | null>(initialError);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState<LeaderboardEntry[] | null>(null);

  useEffect(() => {
    if (authMode) return;
    let cancelled = false;
    api.getLeaderboard(1, 50)
      .then((page) => { if (!cancelled) setExisting(page.items); })
      .catch(() => { if (!cancelled) setExisting(null); });
    return () => { cancelled = true; };
  }, [api, authMode]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      try {
        const player = await api.createPlayer(name.trim());
        onReady({ playerId: player.id });
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          saveAuthMode(true);
          setAuthMode(true);
          setInfo("Cette API exige un compte : POST /players est désactivée. Inscrivez-vous ou connectez-vous.");
          return;
        }
        throw err;
      }
    });
  };

  const onRegister = () =>
    run(async () => {
      const { token } = await api.register(name.trim(), password);
      onReady({ token });
    });

  const onLogin = () =>
    run(async () => {
      const { token } = await api.login(name.trim(), password);
      onReady({ token });
    });

  if (authMode) {
    return (
      <section className="card setup">
        <h2>Connexion</h2>
        {info && <p className="info">{info}</p>}
        <form onSubmit={(e) => { e.preventDefault(); void onLogin(); }}>
          <label>
            Nom
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" required minLength={2} maxLength={20} />
          </label>
          <label>
            Mot de passe
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
          <div className="row">
            <button type="submit" className="primary" disabled={busy}>Se connecter</button>
            <button type="button" disabled={busy || password.length < 8} onClick={() => void onRegister()} title="8 caractères minimum">
              Créer un compte
            </button>
          </div>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="hint">
          Mot de passe : 8 caractères minimum.{' '}
          <button type="button" className="link" onClick={() => { saveAuthMode(false); setAuthMode(false); setInfo(null); }}>
            Revenir au mode sans compte
          </button>
        </p>
      </section>
    );
  }

  return (
    <section className="card setup">
      <h2>Choisir un joueur</h2>
      <form onSubmit={onCreate}>
        <label>
          Nouveau joueur
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="ex. alice_42"
            required
            minLength={2}
            maxLength={20}
            pattern="[a-zA-Z0-9_\-]+"
            title="2 à 20 caractères : lettres, chiffres, _ ou -"
          />
        </label>
        <button type="submit" className="primary" disabled={busy}>Créer et jouer</button>
      </form>
      {info && <p className="info">{info}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <details className="existing">
        <summary>Reprendre un joueur existant</summary>
        {existing && existing.length > 0 ? (
          <ul className="player-pick">
            {existing.map((p) => (
              <li key={p.id}>
                <button type="button" className="link" onClick={() => onReady({ playerId: p.id })}>
                  {p.name}
                </button>{' '}
                <span className="muted">{p.elo}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{existing ? 'Aucun joueur pour le moment.' : 'Classement indisponible.'}</p>
        )}
        <form onSubmit={(e) => { e.preventDefault(); if (manualId.trim()) onReady({ playerId: manualId.trim() }); }} className="row">
          <input value={manualId} onChange={(e) => setManualId(e.target.value)} placeholder="ou coller un id de joueur" aria-label="Id du joueur" />
          <button type="submit">Utiliser</button>
        </form>
      </details>
    </section>
  );
}
