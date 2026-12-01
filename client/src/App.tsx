import { API_URL } from './config.ts';
import { GamePage } from './game/GamePage.tsx';
import { useHashRoute } from './hooks/useHashRoute.ts';
import { SpectatorPage } from './spectator/SpectatorPage.tsx';

export function App() {
  const route = useHashRoute();
  const spectator = route.startsWith('/spectateur');

  return (
    <>
      <header className="topbar">
        <h1>
          <a href="#/">Arena</a>
        </h1>
        <nav>
          <a href="#/" className={spectator ? undefined : 'active'}>
            Jouer
          </a>
          <a href="#/spectateur" className={spectator ? 'active' : undefined}>
            Spectateur
          </a>
        </nav>
        <span className="api-url" title="Changer avec ?api=http://hote:port dans l'URL">
          API : <code>{API_URL}</code>
        </span>
      </header>
      {spectator ? <SpectatorPage /> : <GamePage />}
    </>
  );
}
