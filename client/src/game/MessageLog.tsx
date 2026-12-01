import type { LogEntry } from '../hooks/useArenaSocket.ts';

const ARROW = { in: '←', out: '→', info: '•' } as const;

/** Journal des messages WebSocket (le plus récent en haut). */
export function MessageLog({ log, onClear }: { log: LogEntry[]; onClear: () => void }) {
  return (
    <details className="card log" open>
      <summary>
        Journal WebSocket <span className="muted">({log.length})</span>
      </summary>
      <div className="row">
        <button type="button" className="link" onClick={onClear}>
          Vider
        </button>
        <span className="muted">← reçu · → envoyé</span>
      </div>
      <ol className="log-list">
        {log.map((e) => (
          <li key={e.id} className={`log-${e.dir}`}>
            <time>{e.at.toLocaleTimeString('fr-FR')}</time>
            <span className="arrow">{ARROW[e.dir]}</span>
            <code>{e.text}</code>
          </li>
        ))}
      </ol>
    </details>
  );
}
