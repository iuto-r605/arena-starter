import type { Mode } from '../api/types.ts';
import { useNow } from '../hooks/useNow.ts';
import type { Phase } from './gameReducer.ts';

interface Props {
  phase: Phase;
  connected: boolean;
  penaltyUntil: number | null;
  onJoin: (mode: Mode) => void;
  onLeave: () => void;
}

export function QueuePanel({ phase, connected, penaltyUntil, onJoin, onLeave }: Props) {
  const now = useNow(500);
  const penaltyLeft = penaltyUntil ? Math.ceil((penaltyUntil - now) / 1000) : 0;
  const canJoin = connected && phase.kind === 'idle' && penaltyLeft <= 0;

  return (
    <section className="card queue-panel">
      <h2>File d'attente</h2>
      {phase.kind === 'queued' ? (
        <div className="queued">
          <span className="spinner" aria-hidden="true" />
          <span>
            En file <strong>{phase.mode}</strong> depuis {Math.max(0, Math.floor((now - phase.since) / 1000))} s
          </span>
          <button type="button" onClick={onLeave}>
            Quitter la file
          </button>
        </div>
      ) : (
        <div className="row">
          <button type="button" className="primary" disabled={!canJoin} onClick={() => onJoin('1v1')}>
            Jouer en 1v1
          </button>
          <button type="button" className="primary" disabled={!canJoin} onClick={() => onJoin('2v2')}>
            Jouer en 2v2
          </button>
        </div>
      )}
      {penaltyLeft > 0 && <p className="warning">Pénalité de refus : encore {penaltyLeft} s avant de pouvoir rejouer.</p>}
      {!connected && <p className="muted">En attente de la connexion WebSocket…</p>}
    </section>
  );
}
