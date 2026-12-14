import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Reproductor único para las celebraciones del POS (cumpleaños y fidelidad).
 *
 * - Un solo elemento <audio> por celebración: los clics rápidos no inician
 *   reproducciones duplicadas.
 * - Cada intento lleva un número; una respuesta tardía de play() de un intento
 *   ya detenido se ignora.
 * - Al desmontar se detiene y se libera el audio.
 *
 * state: idle | starting | playing | blocked (el navegador exige un gesto) | error
 */
export function useCelebrationAudio(url, { loop = false } = {}) {
  const audioRef = useRef(null);
  const startingRef = useRef(false);
  const attemptRef = useRef(0);
  const mutedRef = useRef(false);
  const [state, setState] = useState('idle');
  const [muted, setMutedState] = useState(false);

  const halt = useCallback(() => {
    attemptRef.current += 1;
    startingRef.current = false;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
  }, []);

  // Detiene y libera el audio al desmontar (también al cerrar la celebración).
  useEffect(() => () => {
    halt();
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.removeAttribute('src');
      audio.load();
      audioRef.current = null;
    }
  }, [halt]);

  const stop = useCallback(() => {
    halt();
    setState('idle');
  }, [halt]);

  const start = useCallback(async () => {
    if (startingRef.current) return;
    if (!audioRef.current) {
      const audio = new Audio(url);
      audio.preload = 'auto';
      audio.loop = loop;
      audio.muted = mutedRef.current;
      audio.onended = () => { startingRef.current = false; setState('idle'); };
      audioRef.current = audio;
    }
    const audio = audioRef.current;
    const attempt = ++attemptRef.current;
    startingRef.current = true;
    setState('starting');
    audio.currentTime = 0;
    try {
      await audio.play();
      if (attempt !== attemptRef.current) return; // se detuvo mientras arrancaba
      startingRef.current = false;
      setState('playing');
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      startingRef.current = false;
      // AbortError: pause() interrumpió el arranque; NotAllowedError: reproducción automática bloqueada.
      setState(error?.name === 'AbortError' ? 'idle' : error?.name === 'NotAllowedError' ? 'blocked' : 'error');
    }
  }, [loop, url]);

  /** Segundo clic mientras suena (o mientras arranca): detener. */
  const toggle = useCallback(() => {
    if (state === 'playing' || startingRef.current) {
      stop();
      return undefined;
    }
    return start();
  }, [start, state, stop]);

  const setMuted = useCallback((value) => {
    mutedRef.current = value;
    if (audioRef.current) audioRef.current.muted = value;
    setMutedState(value);
  }, []);

  return { state, active: state === 'playing' || state === 'starting', muted, start, stop, toggle, setMuted };
}
