import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AmbientMusicContext } from './ambientMusicContext.js';

const STORAGE_KEY = 'nova.ambientMusic';
const DEFAULT_PREFERENCE = { enabled: false, volume: 0.15, muted: false };
const AUDIO_URL = '/audio/ambiente.mp3';

function readPreference() {
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (!stored) return DEFAULT_PREFERENCE;

  let parsed;
  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    if (error instanceof SyntaxError) return DEFAULT_PREFERENCE;
    throw error;
  }

  const volume = Number.isFinite(parsed?.volume)
    ? Math.min(1, Math.max(0, parsed.volume))
    : DEFAULT_PREFERENCE.volume;
  return {
    enabled: parsed?.enabled === true,
    volume,
    muted: parsed?.muted === true,
  };
}

export function AmbientMusicProvider({ children }) {
  const [preference, setPreference] = useState(readPreference);
  const preferenceRef = useRef(preference);
  const [status, setStatus] = useState('idle');
  const audioRef = useRef(null);
  const attemptRef = useRef(0);
  const inFlightRef = useRef(false);
  // Pausas temporales (celebraciones con sonido propio): no cambian la preferencia del usuario.
  const holdsRef = useRef(new Set());
  const resumeAfterHoldRef = useRef(false);

  preferenceRef.current = preference;
  const statusRef = useRef(status);
  statusRef.current = status;

  const updatePreference = useCallback((patch) => {
    const next = { ...preferenceRef.current, ...patch };
    preferenceRef.current = next;
    setPreference(next);
    return next;
  }, []);

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preference));
  }, [preference]);

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const audio = new Audio(AUDIO_URL);
      audio.loop = true;
      audio.preload = 'none';
      audioRef.current = audio;
    }
    return audioRef.current;
  }, []);

  const play = useCallback(async (enable = false) => {
    const currentPreference = enable
      ? updatePreference({ enabled: true })
      : preferenceRef.current;
    if (!currentPreference.enabled || inFlightRef.current || holdsRef.current.size) return;

    inFlightRef.current = true;
    const attempt = ++attemptRef.current;
    try {
      const audio = ensureAudio();
      audio.volume = currentPreference.volume;
      audio.muted = currentPreference.muted;
      await audio.play();
      if (attempt === attemptRef.current) setStatus('playing');
    } catch (error) {
      if (attempt !== attemptRef.current || error?.name === 'AbortError') return;
      setStatus(error?.name === 'NotAllowedError' ? 'blocked' : 'error');
    } finally {
      if (attempt === attemptRef.current) inFlightRef.current = false;
    }
  }, [ensureAudio, updatePreference]);

  const pause = useCallback(() => {
    updatePreference({ enabled: false });
    attemptRef.current += 1;
    inFlightRef.current = false;
    audioRef.current?.pause();
    setStatus('idle');
  }, [updatePreference]);

  const hold = useCallback((token) => {
    holdsRef.current.add(token);
    if (holdsRef.current.size !== 1) return;
    resumeAfterHoldRef.current = statusRef.current === 'playing' || inFlightRef.current;
    attemptRef.current += 1;
    inFlightRef.current = false;
    audioRef.current?.pause();
    setStatus((current) => (current === 'playing' ? 'suspended' : current));
  }, []);

  const release = useCallback((token) => {
    if (!holdsRef.current.delete(token) || holdsRef.current.size) return;
    setStatus((current) => (current === 'suspended' ? 'idle' : current));
    if (resumeAfterHoldRef.current && preferenceRef.current.enabled) {
      resumeAfterHoldRef.current = false;
      void play();
    }
  }, [play]);

  const setVolume = useCallback((value) => {
    const volume = Math.min(1, Math.max(0, Number(value)));
    updatePreference({ volume });
    if (audioRef.current) audioRef.current.volume = volume;
    if (preferenceRef.current.enabled && status !== 'playing') void play();
  }, [play, status, updatePreference]);

  const toggleMuted = useCallback(() => {
    const muted = !preferenceRef.current.muted;
    updatePreference({ muted });
    if (audioRef.current) audioRef.current.muted = muted;
    if (preferenceRef.current.enabled && status !== 'playing') void play();
  }, [play, status, updatePreference]);

  useEffect(() => {
    if (!preference.enabled || status === 'playing') return undefined;

    const resumeAfterGesture = (event) => {
      if (event.target?.closest?.('.ambient-music-control')) return;
      void play();
    };
    window.addEventListener('pointerdown', resumeAfterGesture);
    window.addEventListener('keydown', resumeAfterGesture);
    return () => {
      window.removeEventListener('pointerdown', resumeAfterGesture);
      window.removeEventListener('keydown', resumeAfterGesture);
    };
  }, [play, preference.enabled, status]);

  useEffect(() => () => {
    attemptRef.current += 1;
    inFlightRef.current = false;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audioRef.current = null;
    }
  }, []);

  const value = useMemo(() => ({
    enabled: preference.enabled,
    volume: preference.volume,
    muted: preference.muted,
    status,
    play,
    pause,
    setVolume,
    toggleMuted,
    hold,
    release,
  }), [hold, pause, play, preference, release, setVolume, status, toggleMuted]);

  return <AmbientMusicContext.Provider value={value}>{children}</AmbientMusicContext.Provider>;
}
