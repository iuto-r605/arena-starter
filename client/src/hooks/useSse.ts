import { useEffect, useState } from 'react';

export type SseStatus = 'connecting' | 'open' | 'error';

/**
 * S'abonne à un flux SSE et renvoie la dernière donnée reçue pour `eventName`.
 *
 * - `EventSource` se reconnecte tout seul après une coupure : on se contente
 *   d'exposer l'état ('error' pendant la coupure).
 * - Le nettoyage de l'effet ferme le flux : indispensable, sinon chaque
 *   re-montage (navigation, StrictMode…) laisserait une connexion ouverte.
 */
export function useSse<T>(url: string | null, eventName: string): { data: T | null; status: SseStatus } {
  const [data, setData] = useState<T | null>(null);
  const [status, setStatus] = useState<SseStatus>('connecting');

  useEffect(() => {
    if (!url) return;
    setStatus('connecting');
    const source = new EventSource(url);
    const onEvent = (ev: MessageEvent<string>) => {
      try {
        setData(JSON.parse(ev.data) as T);
      } catch {
        // donnée illisible : on l'ignore
      }
    };
    source.addEventListener(eventName, onEvent as EventListener);
    source.onopen = () => setStatus('open');
    source.onerror = () => setStatus('error');
    return () => {
      source.removeEventListener(eventName, onEvent as EventListener);
      source.close();
    };
  }, [url, eventName]);

  return { data, status };
}
