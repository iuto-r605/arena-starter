import { EloDelta } from '../components/EloDelta.tsx';
import { RESULT_LABEL } from '../api/messages.ts';
import type { Outcome } from './gameReducer.ts';

/** Issue du dernier match : Elo avant → après, contestation ou annulation. */
export function OutcomeBanner({ outcome }: { outcome: Outcome }) {
  if (outcome.kind === 'finished') {
    return (
      <section className={`card outcome outcome-${outcome.result}`}>
        <h2>{RESULT_LABEL[outcome.result]}</h2>
        <p className="elo-change">
          Elo {outcome.eloBefore} → <strong>{outcome.eloAfter}</strong> <EloDelta delta={outcome.eloAfter - outcome.eloBefore} />
        </p>
      </section>
    );
  }
  if (outcome.kind === 'disputed') {
    return (
      <section className="card outcome outcome-disputed">
        <h2>Résultat contesté</h2>
        <p>Les déclarations ne concordent pas : le match est enregistré comme contesté, sans changement d'Elo.</p>
      </section>
    );
  }
  return (
    <section className="card outcome outcome-cancelled">
      <h2>Match annulé</h2>
      <p>
        {outcome.reason === 'declined' ? 'Un joueur a refusé.' : "Tout le monde n'a pas accepté à temps."}{' '}
        {outcome.requeued ? 'Vous êtes remis en tête de file.' : 'Vous ne retournez pas en file.'}
      </p>
    </section>
  );
}
