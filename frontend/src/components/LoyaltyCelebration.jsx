import { useCallback, useEffect, useState } from 'react';
import { useCelebrationAudio } from '../hooks/useCelebrationAudio.js';

export const LOYALTY_SONG_URL = '/audio/fidelidad.mp3';
const COUNTER_MS = 1800;
const CONFETTI_COLORS = ['#d4af37', '#f5d76e', '#16833f', '#0b6b3a', '#ffffff', '#b8860b'];
const numberFormat = new Intl.NumberFormat('es-PE');

const prefersReducedMotion = () => typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Cuenta de 0 al total con desaceleración; sin animación si el sistema la reduce. */
function useCountUp(target) {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? target : 0));
  useEffect(() => {
    if (prefersReducedMotion() || typeof window.requestAnimationFrame !== 'function') {
      setValue(target);
      return undefined;
    }
    let frame;
    let startedAt;
    const step = (time) => {
      startedAt ??= time;
      const progress = Math.min(1, (time - startedAt) / COUNTER_MS);
      const eased = 1 - (1 - progress) ** 3;
      setValue(Math.round(target * eased));
      if (progress < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame?.(frame);
  }, [target]);
  return value;
}

/**
 * Celebración de fidelidad: misma estructura de superposición, cierre con
 * Escape y reproductor que la felicitación de cumpleaños, con identidad
 * verde y dorada. La música empieza sola; si el navegador lo bloquea, se
 * ofrece el botón para reproducirla.
 */
export default function LoyaltyCelebration({ name, purchases, registeredPurchases, demoAdjustment = 0, milestone, onClose }) {
  const song = useCelebrationAudio(LOYALTY_SONG_URL);
  const { start, stop, setMuted } = song;
  const count = useCountUp(purchases);

  useEffect(() => { start(); }, [start]);

  const close = useCallback(() => {
    stop();
    onClose();
  }, [onClose, stop]);

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [close]);

  const audioAction = () => {
    if (song.active) { setMuted(!song.muted); return; }
    setMuted(false);
    start();
  };

  const audioLabel = song.active
    ? (song.muted ? '🔇 Activar sonido' : '🔊 Silenciar música')
    : '▶ Reproducir música';

  return <div className="loyalty-overlay" role="dialog" aria-modal="true" aria-labelledby="loyalty-title" aria-describedby="loyalty-message">
    <div className="loyalty-rays" aria-hidden="true" />
    <div className="loyalty-confetti" aria-hidden="true">{Array.from({ length: 60 }, (_, index) => <i key={index} style={{
      left: `${(index * 1.7 + (index % 3) * 11) % 100}%`,
      backgroundColor: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
      animationDuration: `${3.2 + (index % 8) * 0.38}s`,
      animationDelay: `${-(index % 14) * 0.41}s`,
    }} />)}</div>
    <div className="loyalty-sparkles" aria-hidden="true">{Array.from({ length: 14 }, (_, index) => <span key={index} style={{
      left: `${(index * 7.3 + 4) % 96}%`, top: `${(index * 13.7 + 6) % 90}%`, animationDelay: `${-(index % 7) * 0.35}s`,
    }}>{index % 3 === 0 ? '★' : '✦'}</span>)}</div>

    <section className="loyalty-card">
      <div className="loyalty-emblem" aria-hidden="true">
        <span className="loyalty-crown">👑</span>
        <span className="loyalty-trophy">🏆</span>
      </div>
      <p className="loyalty-eyebrow">NOVA MARKET · PROGRAMA DE FIDELIDAD</p>
      {milestone && <p className="loyalty-badge">Hito {numberFormat.format(milestone.threshold)} · {milestone.title}</p>}
      <h1 id="loyalty-title">¡ERES NUESTRO CLIENTE MÁS FIEL!</h1>
      <p className="loyalty-name">{name}</p>
      <div className="loyalty-counter">
        <strong aria-hidden="true" data-testid="loyalty-count">{numberFormat.format(count)}</strong>
        <span aria-hidden="true">compras acumuladas</span>
        <span className="loyalty-sr">{numberFormat.format(purchases)} compras acumuladas</span>
      </div>
      {demoAdjustment > 0 && <p className="loyalty-status">Incluye {numberFormat.format(demoAdjustment)} compras DEMO (ficticias) y {numberFormat.format(registeredPurchases)} reales.</p>}
      <p id="loyalty-message" className="loyalty-message">Gracias por tu confianza y por elegirnos en cada compra.</p>
      <div className="loyalty-actions">
        <button type="button" className={`loyalty-audio${song.active && !song.muted ? ' is-playing' : ''}`}
          onClick={audioAction}>
          {song.active && !song.muted && <span className="birthday-equalizer" aria-hidden="true"><i /><i /><i /></span>}
          {audioLabel}
        </button>
        <button type="button" className="loyalty-close" onClick={close}>Cerrar y continuar con la venta</button>
      </div>
      <p className="loyalty-status" role="status" aria-live="polite">
        {song.state === 'playing' && (song.muted ? 'Música silenciada.' : '♪ Sonando la música de fidelidad…')}
        {song.state === 'starting' && 'Cargando música…'}
        {song.state === 'blocked' && 'El navegador bloqueó la reproducción automática. Pulsa «Reproducir música».'}
        {song.state === 'error' && 'No se pudo reproducir la música. Puedes continuar con la venta.'}
      </p>
    </section>
  </div>;
}
