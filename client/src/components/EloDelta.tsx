/** Affiche une variation d'Elo signée (+12 / −8), colorée. */
export function EloDelta({ delta }: { delta: number }) {
  if (delta === 0) return <span className="delta delta-zero">±0</span>;
  return <span className={`delta ${delta > 0 ? 'delta-up' : 'delta-down'}`}>{delta > 0 ? `+${delta}` : `−${-delta}`}</span>;
}
