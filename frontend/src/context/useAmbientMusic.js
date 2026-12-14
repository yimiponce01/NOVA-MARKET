import { useContext, useEffect, useRef } from 'react';
import { AmbientMusicContext } from './ambientMusicContext.js';

export function useAmbientMusic() {
  const context = useContext(AmbientMusicContext);
  if (!context) throw new Error('useAmbientMusic debe usarse dentro de AmbientMusicProvider');
  return context;
}

/**
 * Pausa la música ambiental mientras `active` sea verdadero (p. ej. una celebración con su propio
 * sonido) y la reanuda al terminar si estaba sonando. Sin AmbientMusicProvider no hace nada.
 */
export function useAmbientMusicHold(active) {
  const context = useContext(AmbientMusicContext);
  const token = useRef(Symbol('ambient-music-hold'));
  const hold = context?.hold;
  const release = context?.release;
  useEffect(() => {
    if (!active || !hold || !release) return undefined;
    const current = token.current;
    hold(current);
    return () => release(current);
  }, [active, hold, release]);
}
