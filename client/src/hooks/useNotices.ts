import { useCallback, useEffect, useRef, useState } from 'react';

export interface Notice {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

/** Petites notifications qui disparaissent seules au bout de quelques secondes. */
export function useNotices(ttlMs = 6000) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => setNotices((list) => list.filter((n) => n.id !== id)), []);

  const notify = useCallback(
    (kind: Notice['kind'], text: string) => {
      const id = nextId.current++;
      setNotices((list) => [...list.slice(-4), { id, kind, text }]);
      const t = setTimeout(() => {
        timers.current.delete(t);
        dismiss(id);
      }, ttlMs);
      timers.current.add(t);
    },
    [dismiss, ttlMs],
  );

  // Nettoyage des timers au démontage.
  useEffect(() => {
    const set = timers.current;
    return () => set.forEach(clearTimeout);
  }, []);

  return { notices, notify, dismiss };
}
