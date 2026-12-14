import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import YearOverYear from '../components/analytics/YearOverYear.jsx';
import { money } from '../utils/format.js';

const flat = (value) => value.replace(/\s+/g, ' ');
/** Texto visible de la sección, con espacios normalizados (Intl usa espacios no separables). */
const sectionText = () => flat(screen.getByRole('region', { name: 'Comparación interanual de ventas' }).textContent);
const amounts = () => [...document.querySelectorAll('.yoy-day strong')].map((node) => flat(node.textContent));

const hourly = (current, previous) => Array.from({ length: 24 }, (_, hour) => ({
  hour, current: 0, previous: 0, currentCumulative: hour >= 10 ? current : 0, previousCumulative: hour >= 10 ? previous : 0,
}));
const report = ({ date, previousDate, current, previous, comparison, sameTime = null, currentStatus = 'complete', previousStatus = 'complete' }) => ({
  filters: { date },
  historyStart: '2025-01-01',
  current: { date, weekday: 'lunes', status: currentStatus, transactions: 10, revenue: current, units: 20, averageTicket: current / 10 },
  previous: { date: previousDate, weekday: 'domingo', status: previousStatus, transactions: previous ? 8 : 0, revenue: previous, units: 16, averageTicket: previous ? previous / 8 : null, adjustedFrom: null },
  comparison: { ...comparison, transactions: { difference: 2, variation: 25 }, partial: currentStatus === 'in_progress' },
  sameTime,
  hourly: hourly(current, previous),
  notes: ['Ventas en estado PAGADA de todas las ventas registradas; fechas comerciales de Lima (America/Lima).'],
  rows: [],
});

describe('comparación interanual de ventas', () => {
  afterEach(cleanup);

  it('muestra hoy, año pasado, diferencia en soles, variación con 2 decimales e indicador de crecimiento', async () => {
    const api = vi.fn(async () => report({ date: '2026-03-16', previousDate: '2025-03-16', current: 850, previous: 620, comparison: { difference: 230, variation: 37.1, trend: 'up' } }));
    render(<YearOverYear api={api} />);
    expect(await screen.findByText('Comparación interanual de ventas')).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith('/reportes/interanual');
    expect(amounts()).toEqual([flat(money(850)), flat(money(620))]);
    expect(flat(screen.getByLabelText('Diferencia en soles').textContent)).toBe(flat(`+${money(230)}`));
    expect(sectionText()).toContain('+37.10 % · Crecimiento');
    expect(screen.getByRole('figure', { name: /Importe acumulado por hora/ })).toBeInTheDocument();
  });

  it('consulta una fecha elegida y muestra «Sin base de comparación» y S/ 0.00 cuando el año anterior no tiene ventas', async () => {
    const api = vi.fn(async (path) => (path.includes('date=2026-02-12')
      ? report({ date: '2026-02-12', previousDate: '2025-02-12', current: 693.7, previous: 0, previousStatus: 'no_sales', comparison: { difference: 693.7, variation: null, trend: 'no_base' } })
      : report({ date: '2026-03-16', previousDate: '2025-03-16', current: 850, previous: 620, comparison: { difference: 230, variation: 37.1, trend: 'up' } })));
    render(<YearOverYear api={api} />);
    await waitFor(() => expect(amounts()[0]).toBe(flat(money(850))));
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2026-02-12' } });
    await waitFor(() => expect(api).toHaveBeenCalledWith('/reportes/interanual?date=2026-02-12'));
    expect(await screen.findByText('Sin ventas registradas ese día')).toBeInTheDocument();
    expect(amounts()).toEqual([flat(money(693.7)), flat(money(0))]);
    expect(screen.getByText('Sin base de comparación')).toBeInTheDocument();
    expect(sectionText()).not.toMatch(/\d %/);
  });

  it('distingue una fecha anterior al historial de una fecha sin ventas', async () => {
    const api = vi.fn(async () => report({ date: '2025-06-01', previousDate: '2024-06-01', current: 1060, previous: 0, previousStatus: 'no_history', comparison: { difference: 1060, variation: null, trend: 'no_base' } }));
    render(<YearOverYear api={api} />);
    expect(await screen.findByText(/Sin registros: anterior al inicio del historial \(01\/01\/2025\)/)).toBeInTheDocument();
    expect(screen.queryByText('Sin ventas registradas ese día')).not.toBeInTheDocument();
  });

  it('marca el día en curso como comparación parcial y compara hasta la misma hora', async () => {
    const api = vi.fn(async () => report({
      date: '2026-12-14', previousDate: '2025-12-14', current: 120, previous: 885.4, currentStatus: 'in_progress',
      comparison: { difference: -765.4, variation: -86.45, trend: 'down' },
      sameTime: { until: '11:30', previousRevenue: 100, previousTransactions: 2, difference: 20, variation: 20, trend: 'up' },
    }));
    render(<YearOverYear api={api} />);
    expect(await screen.findByText('Comparación parcial')).toBeInTheDocument();
    expect(screen.getByText(/Hasta las 11:30/)).toBeInTheDocument();
    expect(sectionText()).toContain('+20.00 % · Crecimiento');
    expect(sectionText()).toContain('−86.45 % · Disminución');
    expect(screen.getByText(/importe de hoy es parcial/)).toBeInTheDocument();
  });
});
