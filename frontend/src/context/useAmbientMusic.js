import { useContext } from 'react';
import { AmbientMusicContext } from './ambientMusicContext.js';

export function useAmbientMusic() {
  const context = useContext(AmbientMusicContext);
  if (!context) throw new Error('useAmbientMusic debe usarse dentro de AmbientMusicProvider');
  return context;
}
