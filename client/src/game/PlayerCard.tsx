import type { Player } from '../api/types.ts';

export function PlayerCard({ player, onLogout }: { player: Player | null; onLogout: () => void }) {
  return (
    <section className="card player-card">
      <div>
        <h2>{player ? player.name : 'Connexion…'}</h2>
        {player && (
          <p className="muted">
            {player.wins} V · {player.losses} D · {player.draws} N
            {player.disputes > 0 && <> · {player.disputes} contesté{player.disputes > 1 ? 's' : ''}</>}
          </p>
        )}
      </div>
      <div className="elo-big" title="Elo actuel">
        {player?.elo ?? '—'}
        <small>Elo</small>
      </div>
      <button type="button" className="link" onClick={onLogout}>
        Changer de joueur
      </button>
    </section>
  );
}
