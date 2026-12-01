const LABELS: Record<string, string> = {
  idle: 'non connecté',
  connecting: 'connexion…',
  open: 'connecté',
  reconnecting: 'reconnexion…',
  closed: 'déconnecté',
  error: 'indisponible',
};

/** Pastille d'état d'une connexion (WebSocket ou SSE). */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const tone = status === 'open' ? 'ok' : status === 'connecting' || status === 'reconnecting' ? 'warn' : 'off';
  return (
    <span className={`badge badge-${tone}`}>
      <span className="dot" aria-hidden="true" />
      {label ? `${label} : ` : ''}
      {LABELS[status] ?? status}
    </span>
  );
}
