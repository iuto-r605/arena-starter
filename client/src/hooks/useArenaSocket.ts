import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ClientMessage, ServerMessage } from '../api/types.ts';

export type SocketStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface LogEntry {
  id: number;
  at: Date;
  dir: 'in' | 'out' | 'info';
  text: string;
}

interface Options {
  /** URL complète (ws://…/ws?playerId=… ou ?token=…) ; null = pas de connexion. */
  url: string | null;
  onMessage: (msg: ServerMessage) => void;
  /** Fermeture définitive (4000, 4401, 4404) : pas de reconnexion automatique. */
  onFatalClose?: (code: number, reason: string) => void;
}

/** Codes de fermeture après lesquels se reconnecter ne servirait à rien. */
const FATAL_CODES = new Set([4000, 4401, 4404]);
const MAX_LOG = 300;

/**
 * Connexion WebSocket au serveur Arena, avec :
 * - reconnexion automatique (attente 1 s, 2 s, 4 s… plafonnée à 10 s) ;
 * - journal des messages entrants / sortants ;
 * - callbacks stockés dans des refs : changer `onMessage` ne rouvre pas la connexion.
 */
export function useArenaSocket({ url, onMessage, onFatalClose }: Options) {
  const [status, setStatus] = useState<SocketStatus>('idle');
  const [log, setLog] = useState<LogEntry[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const onMessageRef = useRef(onMessage);
  const onFatalRef = useRef(onFatalClose);
  const nextId = useRef(0);
  // On ne modifie pas une ref pendant le rendu : on la met à jour après chaque rendu.
  useLayoutEffect(() => {
    onMessageRef.current = onMessage;
    onFatalRef.current = onFatalClose;
  });

  const addLog = useCallback((dir: LogEntry['dir'], text: string) => {
    const entry = { id: nextId.current++, at: new Date(), dir, text };
    setLog((prev) => [entry, ...prev].slice(0, MAX_LOG));
  }, []);

  useEffect(() => {
    if (!url) {
      setStatus('idle');
      return;
    }
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;

    const connect = () => {
      setStatus((s) => (s === 'idle' || s === 'closed' ? 'connecting' : 'reconnecting'));
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        delay = 1000;
        setStatus('open');
        addLog('info', 'Connecté');
      };
      ws.onmessage = (ev) => {
        addLog('in', String(ev.data));
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }
        onMessageRef.current(msg);
      };
      ws.onclose = (ev) => {
        if (wsRef.current === ws) wsRef.current = null;
        if (disposed) return;
        addLog('info', `Déconnecté (code ${ev.code}${ev.reason ? ` : ${ev.reason}` : ''})`);
        if (FATAL_CODES.has(ev.code)) {
          setStatus('closed');
          onFatalRef.current?.(ev.code, ev.reason);
          return;
        }
        setStatus('reconnecting');
        addLog('info', `Nouvelle tentative dans ${delay / 1000} s`);
        retryTimer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 10000);
      };
    };

    connect();
    return () => {
      // Démontage ou changement d'URL : on coupe sans se reconnecter.
      disposed = true;
      clearTimeout(retryTimer);
      wsRef.current?.close(1000, 'fermeture par le client');
      wsRef.current = null;
    };
  }, [url, addLog]);

  const send = useCallback(
    (msg: ClientMessage): boolean => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        addLog('info', `Non envoyé (pas connecté) : ${msg.type}`);
        return false;
      }
      const text = JSON.stringify(msg);
      ws.send(text);
      addLog('out', text);
      return true;
    },
    [addLog],
  );

  const clearLog = useCallback(() => setLog([]), []);

  return { status, send, log, clearLog };
}
