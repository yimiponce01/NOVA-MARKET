import { useCallback, useEffect, useRef, useState } from 'react';

export const BIRTHDAY_SONG_URL = '/audio/cumpleanos.mp3';

export default function BirthdayCelebration({ name, onClose }) {
  const audioRef = useRef(null);
  const startingRef = useRef(false);
  // idle | starting | playing | error
  const [songState, setSongState] = useState('idle');

  const stopSong = useCallback(() => {
    startingRef.current = false;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
  }, []);

  // Detiene y libera el audio al desmontar (también al cerrar la felicitación).
  useEffect(() => () => {
    stopSong();
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.removeAttribute('src');
      audio.load();
      audioRef.current = null;
    }
  }, [stopSong]);

  const close = useCallback(() => {
    stopSong();
    onClose();
  }, [onClose, stopSong]);

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [close]);

  const toggleSong = async () => {
    // Segundo clic mientras suena (o mientras arranca): detener.
    if (songState === 'playing' || startingRef.current) {
      stopSong();
      setSongState('idle');
      return;
    }
    if (!audioRef.current) {
      const audio = new Audio(BIRTHDAY_SONG_URL);
      audio.preload = 'auto';
      audio.onended = () => { startingRef.current = false; setSongState('idle'); };
      audioRef.current = audio;
    }
    const audio = audioRef.current;
    startingRef.current = true; // evita reproducciones duplicadas por clics rápidos
    setSongState('starting');
    audio.currentTime = 0;
    try {
      await audio.play();
      if (!startingRef.current) return; // se detuvo mientras arrancaba
      startingRef.current = false;
      setSongState('playing');
    } catch (error) {
      startingRef.current = false;
      // AbortError: pause() interrumpió el arranque; no es un fallo.
      setSongState(error?.name === 'AbortError' ? 'idle' : 'error');
    }
  };

  const active = songState === 'playing' || songState === 'starting';

  return <div className="birthday-overlay" role="dialog" aria-modal="true" aria-labelledby="birthday-title">
    <div className="birthday-confetti" aria-hidden="true">{Array.from({ length: 44 }, (_, index) => <i key={index} style={{ left: `${(index * 2.3) % 100}%`, backgroundColor: `hsl(${(index * 47) % 360} 85% 55%)`, animationDuration: `${3 + (index % 7) * 0.42}s`, animationDelay: `${-(index % 12) * 0.45}s` }} />)}</div>
    <div className="birthday-balloons" aria-hidden="true"><span>🎈</span><span>🎈</span><span>🎈</span></div>
    <section className="birthday-card"><div className="birthday-cake" aria-hidden="true">🎂</div>
      <p className="birthday-eyebrow">NOVA MARKET CELEBRA CONTIGO</p><h1 id="birthday-title">¡FELIZ CUMPLEAÑOS!</h1>
      <p className="birthday-name">{name}</p><p className="birthday-message">Que este nuevo año llegue lleno de alegría. ¡Gracias por celebrar con nosotros!</p>
      <div className="birthday-actions">
        <button type="button" className={`birthday-song${active ? ' is-playing' : ''}`} aria-pressed={active} onClick={toggleSong}>
          {active
            ? <><span className="birthday-equalizer" aria-hidden="true"><i /><i /><i /></span>■ Detener saludo</>
            : '♪ Escuchar saludo'}
        </button>
        <button type="button" className="birthday-close" onClick={close}>Cerrar y continuar con la venta</button>
      </div>
      <p className="birthday-song-status" role="status" aria-live="polite">
        {songState === 'playing' && '♪ Sonando «Cumpleaños feliz»…'}
        {songState === 'starting' && 'Cargando saludo…'}
        {songState === 'error' && 'No se pudo reproducir el saludo. Puedes continuar con la venta.'}
      </p>
    </section>
  </div>;
}
