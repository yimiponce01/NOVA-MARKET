import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Componentes con colores fijos posteriores al tema claro/oscuro: deben tener su variante
// oscura para no quedar con texto oscuro sobre paneles oscuros (o texto claro sobre blanco).
const css = readFileSync(path.resolve(process.cwd(), 'src/styles/global.css'), 'utf8');
const darkSelectors = new Set(
  [...css.matchAll(/:root\[data-theme='dark'\]\s+([^,{]+)/g)].map((match) => match[1].trim()),
);

describe('tema oscuro', () => {
  it.each([
    '.customer-panel h3', '.customer-panel > p', '.analytics-limitations', '.analytics-tabs', '.analytics-tabs button.active',
    '.viz-tooltip', '.viz-legend', '.viz-bar-label', '.viz-bar-value', '.viz-meter', '.viz-grid', '.viz-axis',
    '.sales-totals', '.yoy-change.down .yoy-trend', '.inline-message.success', '.sale-deletion', '.sale-deletion-head',
    '.sale-deletion-confirm p', '.receipt-print-card', '.receipt-print-close',
  ])('cubre %s', (selector) => {
    expect(darkSelectors.has(selector)).toBe(true);
  });

  it('mantiene el comprobante impreso como papel blanco en ambos modos', () => {
    expect(css).toMatch(/:root\[data-theme='dark'\] \.receipt-paper \{ background: #fff;/);
  });
});
