import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Serveur de dev sur le port 8080 (origine autorisée par le CORS du serveur Arena).
export default defineConfig({
  plugins: [react()],
  server: { port: 8080, strictPort: true },
  preview: { port: 8080, strictPort: true },
  test: {
    // `pnpm verify` : auto-vérification du dashboard spectateur.
    include: ['verify/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['verify/setup.ts'],
    testTimeout: 5000,
  },
});
