import type { MatchFoundMessage, Result } from '../api/types.ts';
import { RESULT_LABEL } from '../api/messages.ts';

interface Props {
  match: MatchFoundMessage;
  reported: Result | null;
  onReport: (result: Result) => void;
}

/** Match en cours : le joueur déclare le résultat de son point de vue. */
export function MatchPanel({ match, reported, onReport }: Props) {
  const mine = match.yourTeam === 'A' ? match.teamA : match.teamB;
  const theirs = match.yourTeam === 'A' ? match.teamB : match.teamA;
  return (
    <section className="card match-panel">
      <h2>Match en cours ({match.mode})</h2>
      <p>
        <strong>{mine.map((p) => p.name).join(' + ')}</strong> contre <strong>{theirs.map((p) => p.name).join(' + ')}</strong>
      </p>
      {reported ? (
        <p className="info">
          Vous avez déclaré : <strong>{RESULT_LABEL[reported]}</strong>. En attente des autres déclarations…
        </p>
      ) : (
        <>
          <p className="muted">Le jeu est simulé : déclarez le résultat.</p>
          <div className="row">
            <button type="button" className="success" onClick={() => onReport('win')}>Victoire</button>
            <button type="button" className="danger" onClick={() => onReport('loss')}>Défaite</button>
            <button type="button" onClick={() => onReport('draw')}>Nul</button>
          </div>
        </>
      )}
    </section>
  );
}
