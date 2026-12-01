// Messages lisibles (en français) pour les codes d'erreur du contrat.

const MESSAGES: Record<string, string> = {
  // HTTP
  VALIDATION: 'Données invalides.',
  CONFLICT: 'Ce nom est déjà pris.',
  NOT_FOUND: 'Ressource introuvable.',
  UNAUTHORIZED: 'Identifiants invalides ou session expirée.',
  FORBIDDEN: 'Action interdite.',
  RATE_LIMITED: 'Trop de tentatives : patientez un peu avant de réessayer.',
  INTERNAL: 'Erreur interne du serveur.',
  // Moteur (WebSocket)
  ALREADY_IN_QUEUE: 'Vous êtes déjà en file.',
  IN_MATCH: 'Vous êtes déjà dans un match.',
  PENALIZED: 'Pénalité en cours après un refus : réessayez plus tard.',
  NOT_IN_QUEUE: "Vous n'êtes pas en file.",
  MATCH_NOT_FOUND: "Ce match n'existe plus.",
  NOT_PARTICIPANT: 'Vous ne participez pas à ce match.',
  MATCH_NOT_STARTED: "Le match n'a pas encore commencé.",
  ALREADY_REPORTED: 'Vous avez déjà déclaré le résultat.',
};

/** Message à afficher : texte générique du code, suivi du détail du serveur s'il apporte quelque chose. */
export function describeError(code: string, serverMessage?: string): string {
  const base = MESSAGES[code];
  if (!base) return serverMessage || `Erreur ${code}`;
  return serverMessage && serverMessage !== base ? `${base} (${serverMessage})` : base;
}

export const RESULT_LABEL = { win: 'Victoire', loss: 'Défaite', draw: 'Match nul' } as const;
