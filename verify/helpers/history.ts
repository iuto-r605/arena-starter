// Petit générateur déterministe de CSV d'historique pour les vérifications
// (indépendant de tools/generate-history.ts).
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';

export const HEADER = 'playedAt,mode,teamA,teamB,scoreA';

export interface HistoryOptions {
  matches: number;
  players: number;
  seed?: number;
  /** Une ligne invalide toutes les `invalidEvery` lignes (0 = aucune). */
  invalidEvery?: number;
  start?: number;
}

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INVALID = [
  '2025-01-01T00:00:00.000Z,3v3,a1|a2,b1|b2,1',
  'pas-une-date,1v1,xx,yy,1',
  '2025-01-01T00:00:00.000Z,1v1,xx|zz,yy,1',
  '2025-01-01T00:00:00.000Z,1v1,xx,yy,2',
  '2025-01-01T00:00:00.000Z,1v1,xx,yy',
  '2025-01-01T00:00:00.000Z,2v2,aa|bb,aa|cc,0',
];

/** Lignes du CSV (sans l'en-tête), générées à la demande. */
export function* historyLines(o: HistoryOptions): Generator<string> {
  const random = prng(o.seed ?? 7);
  const names = Array.from({ length: o.players }, (_, i) => `joueur_${i}`);
  const start = o.start ?? Date.UTC(2025, 0, 1);
  const pick = (n: number): string[] => {
    const chosen = new Set<string>();
    while (chosen.size < n) chosen.add(names[Math.floor(random() * names.length)]);
    return [...chosen];
  };
  for (let i = 0; i < o.matches; i++) {
    if (o.invalidEvery && i > 0 && i % o.invalidEvery === 0) yield INVALID[(i / o.invalidEvery) % INVALID.length];
    const twoVsTwo = random() < 0.3;
    const ps = pick(twoVsTwo ? 4 : 2);
    const r = random();
    const score = r < 0.45 ? '1' : r < 0.9 ? '0' : '0.5';
    const date = new Date(start + i * 60_000).toISOString();
    yield twoVsTwo
      ? `${date},2v2,${ps[0]}|${ps[1]},${ps[2]}|${ps[3]},${score}`
      : `${date},1v1,${ps[0]},${ps[1]},${score}`;
  }
}

export function historyCsv(o: HistoryOptions): string {
  return [HEADER, ...historyLines(o)].join('\n') + '\n';
}

export async function writeHistoryCsv(path: string, o: HistoryOptions): Promise<void> {
  const out = createWriteStream(path);
  let buffer = `${HEADER}\n`;
  for (const line of historyLines(o)) {
    buffer += `${line}\n`;
    if (buffer.length > 64 * 1024) {
      if (!out.write(buffer)) await once(out, 'drain');
      buffer = '';
    }
  }
  out.end(buffer);
  await once(out, 'finish');
}
