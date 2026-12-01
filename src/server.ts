// Point d'entrée : construit l'application et écoute.
// TODO(TP2) : ouvrir la base de données ; TODO(TP6) : configuration (src/config.ts) et arrêt propre.
import { buildApp } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
const app = buildApp();

await app.listen({ port, host: '0.0.0.0' });
console.log(`Arena écoute sur http://localhost:${port}`);
