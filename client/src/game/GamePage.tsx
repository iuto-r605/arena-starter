import { useCallback, useMemo, useReducer, useState } from 'react';
import { createApi } from '../api/client.ts';
import { describeError, RESULT_LABEL } from '../api/messages.ts';
import type { Mode, Result, ServerMessage } from '../api/types.ts';
import { Notices } from '../components/Notices.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { API_URL, WS_URL } from '../config.ts';
import { useArenaSocket } from '../hooks/useArenaSocket.ts';
import { useNotices } from '../hooks/useNotices.ts';
import { gameReducer, initialGameState } from './gameReducer.ts';
import { LiveSidebar } from './LiveSidebar.tsx';
import { MatchFoundModal } from './MatchFoundModal.tsx';
import { MatchPanel } from './MatchPanel.tsx';
import { MessageLog } from './MessageLog.tsx';
import { OutcomeBanner } from './OutcomeBanner.tsx';
import { PlayerCard } from './PlayerCard.tsx';
import { PlayerSetup } from './PlayerSetup.tsx';
import { QueuePanel } from './QueuePanel.tsx';
import { clearSession, loadSession, saveSession } from './session.ts';
import type { Session } from './session.ts';

export function GamePage() {
  const api = useMemo(() => createApi(API_URL), []);
  const [session, setSession] = useState<Session>(loadSession);
  const [setupError, setSetupError] = useState<string | null>(null);
  /** true après une fermeture 4000 (connexion reprise par un autre onglet). */
  const [paused, setPaused] = useState(false);
  const [state, dispatch] = useReducer(gameReducer, initialGameState);
  const { notices, notify, dismiss } = useNotices();

  const wsUrl = paused
    ? null
    : session.token
      ? `${WS_URL}/ws?token=${encodeURIComponent(session.token)}`
      : session.playerId
        ? `${WS_URL}/ws?playerId=${encodeURIComponent(session.playerId)}`
        : null;

  const refreshPlayer = useCallback(
    (id: string) => {
      api.getPlayer(id).then((player) => dispatch({ type: 'player', player })).catch(() => { /* l'Elo du message suffit */ });
    },
    [api],
  );

  const playerId = state.player?.id ?? session.playerId;

  const onMessage = useCallback(
    (msg: ServerMessage) => {
      dispatch({ type: 'server', msg, now: Date.now() });
      // Rafraîchit la fiche (victoires, défaites…) après chaque match terminé ou contesté.
      if ((msg.type === 'match:finished' || msg.type === 'match:disputed') && playerId) refreshPlayer(playerId);
      switch (msg.type) {
        case 'welcome':
          notify('info', `Connecté en tant que ${msg.player.name}`);
          break;
        case 'error':
          notify('error', describeError(msg.code, msg.message));
          break;
        case 'match:cancelled':
          notify('info', msg.reason === 'declined' ? 'Match annulé : un joueur a refusé.' : 'Match annulé : temps écoulé.');
          break;
        case 'match:finished':
          notify('success', `${RESULT_LABEL[msg.result]} ! Elo ${msg.eloBefore} → ${msg.eloAfter}`);
          break;
        case 'match:disputed':
          notify('error', 'Résultat contesté : les déclarations ne concordent pas.');
          break;
        default:
          break;
      }
    },
    [notify, playerId, refreshPlayer],
  );

  const logout = useCallback((error: string | null = null) => {
    clearSession();
    setSession({});
    setPaused(false);
    setSetupError(error);
    dispatch({ type: 'reset' });
  }, []);

  const onFatalClose = useCallback(
    (code: number) => {
      if (code === 4000) {
        setPaused(true);
        notify('info', 'Connexion reprise par un autre onglet ou une autre fenêtre.');
      } else if (code === 4401) {
        logout("Authentification refusée par le serveur (token absent, invalide ou expiré). Reconnectez-vous.");
      } else if (code === 4404) {
        logout('Joueur inconnu de ce serveur (base réinitialisée ?). Choisissez ou créez un joueur.');
      }
    },
    [logout, notify],
  );

  const { status, send, log, clearLog } = useArenaSocket({ url: wsUrl, onMessage, onFatalClose });

  const onReady = (s: Session) => {
    saveSession(s);
    setSession(s);
    setSetupError(null);
  };

  if (!session.playerId && !session.token) {
    return (
      <main className="layout">
        <div className="main-col">
          <PlayerSetup api={api} onReady={onReady} initialError={setupError} />
        </div>
        <LiveSidebar api={api} apiUrl={API_URL} playerId={undefined} />
      </main>
    );
  }

  const { phase } = state;
  const connected = status === 'open';

  const join = (mode: Mode) => send({ type: 'queue:join', mode });
  const leave = () => send({ type: 'queue:leave' });
  const accept = () => {
    if (phase.kind === 'found' && send({ type: 'match:accept', matchId: phase.match.matchId })) dispatch({ type: 'accepted' });
  };
  const decline = () => {
    if (phase.kind === 'found') send({ type: 'match:decline', matchId: phase.match.matchId });
  };
  const report = (result: Result) => {
    if (phase.kind === 'playing' && send({ type: 'match:report', matchId: phase.match.matchId, result })) dispatch({ type: 'reported', result });
  };

  return (
    <main className="layout">
      <div className="main-col">
        <div className="connection">
          <StatusBadge status={status} label="WebSocket" />
          {paused && (
            <button type="button" onClick={() => setPaused(false)}>
              Reprendre la connexion ici
            </button>
          )}
        </div>
        <PlayerCard player={state.player} onLogout={() => logout()} />
        {phase.kind === 'playing' ? (
          <MatchPanel match={phase.match} reported={phase.reported} onReport={report} />
        ) : (
          <QueuePanel phase={phase} connected={connected} penaltyUntil={state.penaltyUntil} onJoin={join} onLeave={leave} />
        )}
        {state.outcome && phase.kind !== 'playing' && <OutcomeBanner outcome={state.outcome} />}
        <MessageLog log={log} onClear={clearLog} />
      </div>
      <LiveSidebar api={api} apiUrl={API_URL} playerId={playerId} />

      {phase.kind === 'found' && (
        <MatchFoundModal match={phase.match} accepted={phase.accepted} playerId={playerId} onAccept={accept} onDecline={decline} />
      )}
      <Notices notices={notices} onDismiss={dismiss} />
    </main>
  );
}
