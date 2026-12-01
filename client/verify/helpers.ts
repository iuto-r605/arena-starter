// Fabrique le message affiché quand une vérification échoue.
export function msg(attendu: string, indice: string): string {
  return `\n  Attendu : ${attendu}\n  Indice : ${indice}\n`;
}

export const API = 'http://api.test';

export const BOARD = [
  { rank: 2, id: 'b', name: 'bob', elo: 1250, wins: 3, losses: 1, draws: 0 },
  { rank: 1, id: 'a', name: 'alice', elo: 1310, wins: 5, losses: 0, draws: 1 },
  { rank: 3, id: 'c', name: 'carol', elo: 1190, wins: 1, losses: 4, draws: 0 },
];

export const STATS = {
  '1v1': { waiting: 7, avgWaitMs: 1500 },
  '2v2': { waiting: 4, avgWaitMs: 12300 },
};
