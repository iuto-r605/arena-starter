/**
 * Générateur d'historique de matchs Arena (CSV) pour le TP5.
 *
 *   node tools/generate-history.ts --matches 500000 --players 5000 --out data/history.csv --seed 42
 *        [--invalid-rate 0.001] [--start 2026-01-01T00:00:00Z]
 *
 * Format (en-tête inclus) :
 *   playedAt,mode,teamA,teamB,scoreA
 *   2026-01-01T00:00:07.000Z,1v1,player_00042,player_01337,1
 *   2026-01-01T00:00:19.000Z,2v2,player_00007|player_00450,player_02001|player_00003,0.5
 *
 * - Chaque joueur a un NIVEAU CACHÉ ~ N(1500, 300) : l'issue est tirée à partir
 *   de ces niveaux (probabilité de victoire façon Elo, 8 % de nuls). Après
 *   import, le classement devrait donc ressembler à l'ordre des niveaux cachés.
 * - Les dates sont strictement croissantes.
 * - Environ --invalid-rate lignes (0,1 % par défaut) sont volontairement
 *   invalides et variées, pour tester votre validation.
 * - Même --seed => même fichier, octet pour octet.
 *
 * Ce script sert AUSSI D'EXEMPLE d'écriture en stream avec respect de la
 * backpressure : on n'écrit pas plus vite que le disque ne peut absorber.
 * Quand write() renvoie false, le tampon interne du flux est plein : on
 * attend l'événement 'drain' avant de continuer. Ainsi la mémoire reste
 * stable, quelle que soit la taille du fichier produit.
 */
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { parseArgs } from 'node:util';

// `pnpm bots -- --count 200` transmet le "--" tel quel : on l'ignore.
const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values } = parseArgs({
  args: argv,
  options: {
    matches: { type: 'string', default: '500000' },
    players: { type: 'string', default: '5000' },
    out: { type: 'string', default: 'data/history.csv' },
    seed: { type: 'string', default: '42' },
    'invalid-rate': { type: 'string', default: '0.001' },
    start: { type: 'string', default: '2026-01-01T00:00:00Z' },
  },
});

const matchCount = Number(values.matches);
const playerCount = Number(values.players);
const invalidRate = Number(values['invalid-rate']);
const seed = Number(values.seed);
const startMs = Date.parse(values.start!);

if (!Number.isInteger(matchCount) || matchCount < 1 || !Number.isInteger(playerCount) || playerCount < 4
  || !(invalidRate >= 0 && invalidRate < 1) || Number.isNaN(startMs) || !Number.isFinite(seed)) {
  console.error('Usage : node tools/generate-history.ts --matches N --players P(>=4) --out fichier.csv --seed S [--invalid-rate 0.001]');
  process.exit(1);
}

// --- Générateur pseudo-aléatoire déterministe (mulberry32) -----------------
function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(seed);
const randInt = (n: number): number => Math.floor(rand() * n);
function gaussian(mean: number, sd: number): number {
  // Box-Muller
  const u = 1 - rand();
  const v = rand();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// --- Joueurs et niveaux cachés ---------------------------------------------
const width = Math.max(5, String(playerCount).length);
const names = Array.from({ length: playerCount }, (_, i) => `player_${String(i + 1).padStart(width, '0')}`);
const levels = names.map(() => gaussian(1500, 300));

function pickDistinct(k: number): number[] {
  const chosen: number[] = [];
  while (chosen.length < k) {
    const i = randInt(playerCount);
    if (!chosen.includes(i)) chosen.push(i);
  }
  return chosen;
}

const avg = (ids: number[]): number => ids.reduce((s, i) => s + levels[i], 0) / ids.length;

function drawScore(a: number[], b: number[]): string {
  if (rand() < 0.08) return '0.5';
  const pA = 1 / (1 + 10 ** ((avg(b) - avg(a)) / 400));
  return rand() < pA ? '1' : '0';
}

// --- Lignes invalides (variées) --------------------------------------------
function invalidLine(at: string): string {
  const a = names[randInt(playerCount)];
  const b = names[randInt(playerCount)];
  const kinds = [
    () => `${at},1v1,${a}`, // colonnes manquantes
    () => `${at},3v3,${a},${b},1`, // mode inconnu
    () => `${at},1v1,${a},${b},2`, // score hors {0, 0.5, 1}
    () => `${at},1v1,${a},${b},`, // score vide
    () => `pas-une-date,1v1,${a},${b},0`, // date invalide
    () => `${at},2v2,${a},${b},1`, // équipes trop petites pour du 2v2
    () => `${at},1v1,${a}|${b},${names[0]},0`, // équipe trop grande pour du 1v1
    () => `${at},1v1,${a},${a},1`, // même joueur des deux côtés
    () => `${at},1v1,${a},joueur invalide!,0`, // nom avec caractères interdits
    () => `${at},1v1,${a},${b},1,colonne-en-trop`, // colonne en trop
    () => `${at},1v1,${a},${b},victoire`, // score non numérique
  ];
  return kinds[randInt(kinds.length)]();
}

// --- Écriture en stream avec backpressure ----------------------------------
async function main(): Promise<void> {
  const outPath = path.resolve(values.out!);
  await mkdir(path.dirname(outPath), { recursive: true });
  const out = createWriteStream(outPath, { encoding: 'utf8' });
  let streamError: Error | null = null;
  out.on('error', (err) => { streamError = err; });

  // Écrit une ligne ; si le tampon est plein, attend 'drain'.
  async function writeLine(line: string): Promise<void> {
    if (streamError) throw streamError;
    if (!out.write(line + '\n')) await once(out, 'drain');
  }

  const t0 = Date.now();
  let at = startMs;
  let invalid = 0;
  let drains = 0;
  let maxRss = 0;
  out.on('drain', () => { drains++; });

  await writeLine('playedAt,mode,teamA,teamB,scoreA');
  for (let i = 0; i < matchCount; i++) {
    at += 1000 + randInt(29000); // 1 à 30 s entre deux matchs : dates strictement croissantes
    const iso = new Date(at).toISOString();
    if (rand() < invalidRate) {
      await writeLine(invalidLine(iso));
      invalid++;
    }
    const is2v2 = rand() < 0.3;
    const ids = pickDistinct(is2v2 ? 4 : 2);
    const size = is2v2 ? 2 : 1;
    const teamA = ids.slice(0, size);
    const teamB = ids.slice(size);
    await writeLine(
      `${iso},${is2v2 ? '2v2' : '1v1'},${teamA.map((x) => names[x]).join('|')},${teamB.map((x) => names[x]).join('|')},${drawScore(teamA, teamB)}`,
    );
    if (i % 50000 === 0) {
      maxRss = Math.max(maxRss, process.memoryUsage().rss);
      if (i > 0) process.stderr.write(`\r${i.toLocaleString('fr-FR')} matchs écrits…`);
    }
  }
  out.end();
  await once(out, 'finish');
  maxRss = Math.max(maxRss, process.memoryUsage().rss);

  if (matchCount > 50000) process.stderr.write('\n');
  console.log(`Fichier       : ${outPath}`);
  console.log(`Matchs valides: ${matchCount.toLocaleString('fr-FR')}  (+ ${invalid} lignes invalides)`);
  console.log(`Joueurs       : ${playerCount.toLocaleString('fr-FR')}  (seed ${seed})`);
  console.log(`Taille        : ${(out.bytesWritten / 1024 / 1024).toFixed(1)} Mo en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(`Backpressure  : ${drains} attentes de 'drain' ; RSS max ≈ ${(maxRss / 1024 / 1024).toFixed(0)} Mo`);
}

main().catch((err: unknown) => {
  console.error('Erreur :', err instanceof Error ? err.message : err);
  process.exit(1);
});
