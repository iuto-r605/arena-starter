import { useEffect, useMemo, useRef } from 'react';
import type { MatchFoundMessage, PlayerSummary } from '../api/types.ts';
import { useNow } from '../hooks/useNow.ts';

interface Props {
  match: MatchFoundMessage;
  accepted: boolean;
  playerId: string | undefined;
  onAccept: () => void;
  onDecline: () => void;
}

function Team({ title, players, mine, playerId }: { title: string; players: PlayerSummary[]; mine: boolean; playerId?: string }) {
  const avg = Math.round(players.reduce((s, p) => s + p.elo, 0) / players.length);
  return (
    <div className={`team ${mine ? 'team-mine' : ''}`}>
      <h3>
        {title} {mine && <span className="tag">votre équipe</span>}
      </h3>
      <ul>
        {players.map((p) => (
          <li key={p.id} className={p.id === playerId ? 'me' : undefined}>
            <span>{p.name}</span>
            <span className="muted">{p.elo}</span>
          </li>
        ))}
      </ul>
      {players.length > 1 && <p className="muted">Elo moyen {avg}</p>}
    </div>
  );
}

/** Modale « Match trouvé » : équipes, compte à rebours jusqu'à expiresAt, Accepter / Refuser. */
export function MatchFoundModal({ match, accepted, playerId, onAccept, onDecline }: Props) {
  const now = useNow(100);
  const acceptRef = useRef<HTMLButtonElement>(null);
  const expiresAt = useMemo(() => Date.parse(match.expiresAt), [match.expiresAt]);
  // Durée totale estimée à partir du premier rendu (le serveur ne l'envoie pas).
  const total = useMemo(() => Math.max(1000, expiresAt - Date.now()), [expiresAt]);
  const left = Math.max(0, expiresAt - now);

  useEffect(() => acceptRef.current?.focus(), []);

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="match-found-title">
        <h2 id="match-found-title">Match trouvé ! ({match.mode})</h2>
        <div className="teams">
          <Team title="Équipe A" players={match.teamA} mine={match.yourTeam === 'A'} playerId={playerId} />
          <span className="versus">vs</span>
          <Team title="Équipe B" players={match.teamB} mine={match.yourTeam === 'B'} playerId={playerId} />
        </div>
        <div className="countdown" aria-label={`${Math.ceil(left / 1000)} secondes restantes`}>
          <div className="countdown-bar" style={{ width: `${(left / total) * 100}%` }} />
        </div>
        <p className="countdown-text">{Math.ceil(left / 1000)} s pour répondre</p>
        {accepted ? (
          <p className="info">Accepté. En attente des autres joueurs…</p>
        ) : (
          <div className="row center">
            <button ref={acceptRef} type="button" className="primary big" onClick={onAccept} disabled={left === 0}>
              Accepter
            </button>
            <button type="button" className="danger big" onClick={onDecline} disabled={left === 0}>
              Refuser
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
