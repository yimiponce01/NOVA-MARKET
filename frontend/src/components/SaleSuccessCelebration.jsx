import { useCallback, useEffect, useRef } from 'react';

function createAudioContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  return Ctx ? new Ctx() : null;
}

// Reproduce un timbre corto y agradable (sin archivos externos).
export async function playSaleChime(ctxRef) {
  try {
    let ctx = ctxRef?.current;
    if (!ctx) {
      ctx = createAudioContext();
      if (ctxRef) ctxRef.current = ctx;
    }
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch { /* puede fallar sin gesto; se intenta igual */ }
    }
    if (ctx.state === 'closed') return false;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.connect(ctx.destination);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.28, now + 0.02);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 1.0);

    const notes = [
      { freq: 659.25, start: 0, duration: 0.18 },      // E5
      { freq: 880.0, start: 0.12, duration: 0.22 },    // A5
      { freq: 1318.51, start: 0.26, duration: 0.45 },  // E6
    ];

    notes.forEach(({ freq, start, duration }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(1, now + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration);
      osc.connect(gain);
      gain.connect(master);
      osc.start(now + start);
      osc.stop(now + start + duration + 0.02);
    });
    return true;
  } catch {
    return false; // el navegador bloqueó el audio: no interrumpir la venta
  }
}

export function primeSaleAudio(ctxRef) {
  try {
    if (!ctxRef.current) ctxRef.current = createAudioContext();
    const ctx = ctxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    // Desbloqueo silencioso dentro del gesto del usuario para que el sonido
    // pueda reproducirse después de los awaits de la venta.
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.01);
  } catch {
    // sin soporte de audio: la celebración visual sigue funcionando
  }
}

export default function SaleSuccessCelebration({ receiptType, receiptNumber, total, onClose }) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const close = useCallback(() => {
    onCloseRef.current();
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [close]);

  const typeLabel = receiptType === 'FACTURA' ? 'Factura' : 'Boleta';

  return (
    <div className="sale-celebration-backdrop" role="dialog" aria-modal="true" aria-labelledby="sale-success-title" onMouseDown={close}>
      <div className="sale-confetti" aria-hidden="true">
        {Array.from({ length: 36 }, (_, index) => (
          <i
            key={index}
            style={{
              left: `${(index * 2.8) % 100}%`,
              backgroundColor: `hsl(${(index * 37) % 360} 88% 58%)`,
              animationDuration: `${2.8 + (index % 6) * 0.35}s`,
              animationDelay: `${(index % 10) * 0.07}s`,
              width: `${8 + (index % 3) * 3}px`,
              height: `${12 + (index % 4) * 3}px`,
            }}
          />
        ))}
      </div>
      <section className="sale-celebration-card" onMouseDown={(event) => event.stopPropagation()}>
        <div className="sale-success-glow" aria-hidden="true" />
        <div className="sale-success-icon-wrap" aria-hidden="true">
          <div className="sale-success-icon-ring" />
          <div className="sale-success-icon">
            <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </div>
        </div>
        <p className="sale-success-eyebrow">NOVA MARKET</p>
        <h2 id="sale-success-title">¡Venta completada con éxito!</h2>
        <p className="sale-success-message">La transacción fue confirmada y el comprobante quedó registrado correctamente.</p>
        <div className="sale-success-details">
          <div className="sale-success-detail">
            <div className="sale-success-detail-label">
              <span className="sale-success-detail-icon">🧾</span>
              <span>Comprobante</span>
            </div>
            <strong>{typeLabel} {receiptNumber}</strong>
          </div>
          <div className="sale-success-detail total">
            <div className="sale-success-detail-label">
              <span className="sale-success-detail-icon">💰</span>
              <span>Total cobrado</span>
            </div>
            <strong>S/ {Number(total).toFixed(2)}</strong>
          </div>
        </div>
        <button type="button" className="btn btn-primary sale-success-close" onClick={close}>
          <span>Continuar</span>
        </button>
      </section>
    </div>
  );
}
