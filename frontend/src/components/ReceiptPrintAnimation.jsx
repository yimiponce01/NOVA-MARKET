import { Check, Printer, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { money } from '../utils/format.js';

export default function ReceiptPrintAnimation({ receipt, total, onClose }) {
  const prefersReducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [paperPrinted, setPaperPrinted] = useState(prefersReducedMotion);
  const type = receipt.type || receipt.tipo || '';
  const typeLabel = type === 'FACTURA' ? 'Factura' : type === 'BOLETA' ? 'Boleta' : type;
  const series = receipt.serie || receipt.series;
  const number = receipt.numero || receipt.number;
  const amount = receipt.monto_total ?? receipt.total ?? total;

  useEffect(() => {
    if (prefersReducedMotion) return undefined;
    const timer = window.setTimeout(() => setPaperPrinted(true), 1000);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion]);

  return <section className="receipt-print-card" role="status" aria-live="polite" aria-atomic="true">
    <button className="receipt-print-close" type="button" aria-label="Cerrar confirmación del comprobante" onClick={onClose}><X /></button>
    <div className="receipt-printer-stage">
      <div className="receipt-paper-print">
        <small>COMPROBANTE</small>
        {typeLabel && <strong>{typeLabel}</strong>}
        {series && number && <span>{series}-{number}</span>}
        {amount != null && <b>{money(amount)}</b>}
      </div>
      <div className="receipt-printer"><Printer aria-hidden="true" /></div>
    </div>
    {paperPrinted && <div className="receipt-print-confirmation">
      <span className="receipt-print-check"><Check aria-hidden="true" /></span>
      <strong>Comprobante generado</strong>
    </div>}
  </section>;
}

export function playReceiptPrintSound() {
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) return;

  try {
    const context = new AudioContextConstructor();
    const startSound = () => {
      if (context.state !== 'running') return;
      const duration = 0.34;
      const buffer = context.createBuffer(1, context.sampleRate * duration, context.sampleRate);
      const channel = buffer.getChannelData(0);
      for (let index = 0; index < channel.length; index += 1) channel[index] = (Math.random() * 2 - 1) * 0.35;

      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const volume = context.createGain();
      const now = context.currentTime;
      source.buffer = buffer;
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      volume.gain.setValueAtTime(0.0001, now);
      volume.gain.linearRampToValueAtTime(0.025, now + 0.025);
      volume.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      source.connect(filter);
      filter.connect(volume);
      volume.connect(context.destination);
      source.onended = () => { context.close().catch(() => {}); };
      source.start(now);
      source.stop(now + duration);
    };

    Promise.resolve(context.state === 'suspended' ? context.resume() : undefined)
      .then(startSound)
      .catch(() => {});
  } catch {
    // Audio is decorative; a blocked or unavailable sound must not affect confirmation.
  }
}
