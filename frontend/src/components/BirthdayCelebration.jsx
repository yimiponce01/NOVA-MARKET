import { useCallback, useEffect } from 'react';
import { useCelebrationAudio } from '../hooks/useCelebrationAudio.js';

export const BIRTHDAY_SONG_URL = '/audio/cumpleanos.mp3';

export default function BirthdayCelebration({ name, onClose }) {
  // Reproductor compartido con la celebración de fidelidad. Aquí no hay
  // reproducción automática: la canción solo suena al pulsar el botón.
  const song = useCelebrationAudio(BIRTHDAY_SONG_URL);
  const { stop } = song;
  const songState = song.state;

  const close = useCallback(() => {
    stop();
    onClose();
  }, [onClose, stop]);

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [close]);

  const toggleSong = () => { song.toggle(); };
  const active = song.active;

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
        {(songState === 'error' || songState === 'blocked') && 'No se pudo reproducir el saludo. Puedes continuar con la venta.'}
      </p>
    </section>
  </div>;
}
