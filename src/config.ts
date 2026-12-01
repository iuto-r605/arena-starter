// Configuration par variables d'environnement (TP6). Voir l'énoncé du TP6.
export interface Config {
  port: number;
  dbPath: string;
  jwtSecret: string;
  logLevel: string;
}

/** Erreur de configuration : son message liste TOUS les problèmes trouvés. */
export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Configuration invalide :\n- ${problems.join('\n- ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export function loadConfig(_env: NodeJS.ProcessEnv = process.env): Config {
  throw new Error('TODO(TP6): implémenter loadConfig (reprenez votre TD6)');
}
