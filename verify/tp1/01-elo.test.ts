import { describe, it } from 'node:test';
import { check, checkEqual, importExport } from '../helpers/index.ts';

type Score = 0 | 0.5 | 1;
type ComputeElo = (a: number, b: number, s: Score, k?: number) => { a: number; b: number };
type ComputeTeamElo = (a: number[], b: number[], s: Score, k?: number) => { a: number[]; b: number[] };

const T = { timeout: 5000 };

describe('TP1 — Domaine : calcul de l’Elo', () => {
  it('expectedScore() donne la probabilité de victoire', T, async () => {
    const expectedScore = await importExport<(a: number, b: number) => number>('domain/elo.ts', 'expectedScore');
    check(Math.abs(expectedScore(1200, 1200) - 0.5) < 1e-9, 'expectedScore(1200, 1200) = 0.5', 'formule : 1 / (1 + 10^((Rb − Ra) / 400)).');
    const strong = expectedScore(1600, 1200);
    check(Math.abs(strong - 0.909) < 0.001, `expectedScore(1600, 1200) ≈ 0.909 (obtenu : ${strong})`, 'attention au signe de (Rb − Ra).');
  });

  it('computeElo() calcule les nouveaux Elo en 1v1 (arrondis, somme conservée)', T, async () => {
    const computeElo = await importExport<ComputeElo>('domain/elo.ts', 'computeElo');
    checkEqual(computeElo(1200, 1200, 1), { a: 1216, b: 1184 }, 'computeElo(1200, 1200, 1)', 'K = 32 par défaut, variation = K × (score − score attendu).');
    checkEqual(computeElo(1200, 1200, 0.5), { a: 1200, b: 1200 }, 'computeElo(1200, 1200, 0.5) (match nul entre égaux)');
    const upset = computeElo(1200, 1600, 1);
    checkEqual(upset, { a: 1229, b: 1571 }, 'computeElo(1200, 1600, 1) (exploit du plus faible)', 'les nouveaux Elo sont arrondis à l’entier (Math.round).');
    checkEqual(computeElo(1500, 1500, 1, 16), { a: 1508, b: 1492 }, 'computeElo(1500, 1500, 1, 16) (facteur K personnalisé)');
  });

  it('computeTeamElo() utilise l’Elo moyen de chaque équipe', T, async () => {
    const computeTeamElo = await importExport<ComputeTeamElo>('domain/elo.ts', 'computeTeamElo');
    // Moyennes 1200 vs 1200 → variation de 16 pour chaque joueur.
    checkEqual(
      computeTeamElo([1000, 1400], [1100, 1300], 1),
      { a: [1016, 1416], b: [1084, 1284] },
      'computeTeamElo([1000, 1400], [1100, 1300], 1)',
      'Elo d’équipe = moyenne ; chaque joueur reçoit la variation de son équipe.',
    );
  });

  it('computeTeamElo() applique la même variation (arrondie) à tous les coéquipiers', T, async () => {
    const computeTeamElo = await importExport<ComputeTeamElo>('domain/elo.ts', 'computeTeamElo');
    const r = computeTeamElo([1500, 1700], [1300, 1500], 0);
    const deltasA = r.a.map((v, i) => v - [1500, 1700][i]);
    const deltasB = r.b.map((v, i) => v - [1300, 1500][i]);
    check(deltasA[0] === deltasA[1] && deltasB[0] === deltasB[1], `même variation pour les deux coéquipiers (obtenu : A ${deltasA}, B ${deltasB})`);
    check(Number.isInteger(deltasA[0]) && deltasA[0] === -deltasB[0], `variation de B = opposé de celle de A, entière (obtenu : A ${deltasA[0]}, B ${deltasB[0]})`, 'arrondissez une seule fois la variation de l’équipe.');
    checkEqual(deltasA[0], -24, 'variation de l’équipe favorite (1600 de moyenne contre 1400) battue', '32 × (0 − 0.76) ≈ −24.');
  });
});
