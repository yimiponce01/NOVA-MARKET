import { useEffect, useRef } from 'react';
import { onDataChanged } from '../services/dataEvents.js';

/**
 * Vuelve a ejecutar `refresh` (en segundo plano) cuando:
 * - otra pantalla avisa de cambios en `topics` (notifyDataChanged),
 * - la pestaña vuelve a estar visible y los datos tienen más de `staleMs`,
 * - cada `interval` ms, solo con la pestaña visible (0 = sin recarga periódica).
 * `lastLoadedAt()` devuelve el instante (ms) de los datos mostrados.
 */
export function useAutoRefresh(refresh, { topics = [], interval = 0, staleMs = 60_000, lastLoadedAt = () => 0 } = {}) {
  const latest = useRef({ refresh, lastLoadedAt });
  latest.current = { refresh, lastLoadedAt };
  const topicKey = topics.join(',');

  useEffect(() => {
    const wanted = new Set(topicKey.split(',').filter(Boolean));
    const offData = wanted.size
      ? onDataChanged((changed) => { if (changed.some((topic) => wanted.has(topic))) latest.current.refresh(); })
      : () => {};
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - latest.current.lastLoadedAt() > staleMs) latest.current.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = interval ? setInterval(() => { if (document.visibilityState === 'visible') latest.current.refresh(); }, interval) : null;
    return () => { offData(); document.removeEventListener('visibilitychange', onVisible); if (timer) clearInterval(timer); };
  }, [topicKey, interval, staleMs]);
}
