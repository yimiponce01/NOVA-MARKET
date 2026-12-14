import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AnalyticsPanel from '../components/analytics/AnalyticsPanel.jsx';

const metrics = (revenue, transactions) => ({ revenue, transactions, units: transactions * 2, averageTicket: transactions ? Math.round((revenue / transactions) * 100) / 100 : null });
const insufficient = { status: 'insufficient_data', reason: 'Se necesitan al menos 28 días de historial.', backtest: null };
const projection = (revenue = insufficient) => ({
  estimate: true, anchor: '2026-12-12', method: 'Nivel de 28 días + tendencia amortiguada.',
  revenue, transactions: revenue,
  limitations: ['Es una estimación estadística: no son ventas registradas.'],
});

const summaryReport = (overrides = {}) => ({
  summary: {
    ...metrics(120, 3), days: 30, activeDays: 2, emptyDays: 28,
    longestEmptyStreak: { from: '2026-11-14', to: '2026-12-08', days: 25 },
    identifiedCustomers: 2, identifiedTransactions: 3, previousPeriod: null,
  },
  projection: projection(),
  loyalty: { year: 2026, goal: 500, customers: [{ customerId: 1, name: 'Christian Dominguez Alvarado', dni: '****8999', purchases: 499, goal: 500, remaining: 1, reached: false, progress: 99.8, revenue: 1 }] },
  rows: [
    { metric: 'Transacciones', value: 3, previousPeriod: null },
    { metric: 'Importe (S/)', value: 120, previousPeriod: null },
  ],
  ...overrides,
});

describe('panel de inteligencia comercial', () => {
  let api;
  beforeEach(() => {
    api = vi.fn(async (path) => {
      if (path === '/categorias') return [{ id: 1, name: 'Abarrotes' }];
      if (path.startsWith('/reportes/interanual')) return null;
      if (path.startsWith('/reportes/resumen')) return summaryReport();
      if (path.startsWith('/reportes/temporal')) {
        const series = [
          { period: '2026-10', label: 'oct 2026', partial: false, empty: false, ...metrics(500, 10) },
          { period: '2026-11', label: 'nov 2026', partial: false, empty: true, ...metrics(0, 0) },
          { period: '2026-12', label: 'dic 2026', partial: true, empty: false, ...metrics(200, 4) },
        ];
        return {
          series,
          forecast: [
            { period: '2026-12', label: 'dic 2026', actualRevenue: 200, projectedRevenue: 300, expected: 500, low: 400, high: 600 },
            { period: '2027-01', label: 'ene 2027', actualRevenue: 0, projectedRevenue: 700, expected: 700, low: 500, high: 900 },
          ],
          projection: projection({ status: 'ok', backtest: { days: 14, wape: 20 } }),
          summary: { periods: 3, emptyPeriods: 1, partialPeriods: 1, best: { label: 'oct 2026', revenue: 500 }, worst: { label: 'nov 2026', revenue: 0 } },
          weekdayProfile: ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'].map((name, day) => ({ day, name, averageRevenue: 10, averageTransactions: 1 })),
          hourlyProfile: Array.from({ length: 24 }, (_, hour) => ({ hour, transactions: hour === 10 ? 3 : 0, revenue: 0 })),
          rows: series,
        };
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
  });
  afterEach(cleanup);

  it('carga el resumen de todos los registros y explica que la proyección no está disponible sin historial suficiente', async () => {
    render(<AnalyticsPanel api={api} canExport={false} />);
    expect(await screen.findByText(/Sin proyección: Se necesitan al menos 28 días/)).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith('/reportes/resumen?granularity=month');
    expect(screen.getByText('28 de 30')).toBeInTheDocument();
    expect(screen.getByText(/Racha más larga: 25 días/)).toBeInTheDocument();
    expect(screen.getByText('No son ventas registradas')).toBeInTheDocument();
    expect(screen.getByText('3 compras con cliente')).toBeInTheDocument();
    // El contador muestra 499/500 sin distinguir el origen del cliente.
    const loyalty = screen.getByRole('table', { name: /Clientes con más compras/ });
    expect(within(loyalty).queryByText('DEMO')).not.toBeInTheDocument();
    expect(within(loyalty).getByText('499/500')).toBeInTheDocument();
    expect(within(loyalty).getByRole('meter')).toHaveAttribute('aria-valuenow', '499');
    expect(screen.queryByRole('button', { name: /Descargar CSV/ })).not.toBeInTheDocument();
  });

  it('no ofrece selector de procedencia ni textos real/DEMO y nunca envía dataset', async () => {
    render(<AnalyticsPanel api={api} canExport />);
    await screen.findByText(/Sin proyección/);
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    for (const text of [/Datos reales/, /Datos DEMO/, /Real \+ DEMO/, /Real frente a DEMO/]) expect(screen.queryByText(text)).not.toBeInTheDocument();
    expect(screen.getByText(/Todas las ventas registradas/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Análisis temporal' }));
    await screen.findByRole('table', { name: 'Tabla de periodos' });
    expect(api.mock.calls.every(([path]) => !path.includes('dataset'))).toBe(true);
    expect(screen.getByRole('button', { name: /Descargar CSV/ })).toBeInTheDocument();
  });

  it('muestra el análisis temporal con periodos vacíos y el periodo en curso proyectado una sola vez', async () => {
    render(<AnalyticsPanel api={api} canExport={false} />);
    await screen.findByText(/Sin proyección/);
    fireEvent.click(screen.getByRole('tab', { name: 'Análisis temporal' }));
    const table = await screen.findByRole('table', { name: 'Tabla de periodos' });
    expect(within(table).getByText('Sin ventas')).toBeInTheDocument();
    expect(within(table).getByText('Parcial')).toBeInTheDocument();
    // Eje X: oct, nov, dic (real + proyección) y ene proyectado; diciembre no se repite.
    const axis = [...document.querySelectorAll('.viz-figure svg text.viz-axis')].map((node) => node.textContent);
    expect(axis.filter((label) => label === 'dic 2026')).toHaveLength(1);
    expect(axis).toContain('ene 2027');
    expect(screen.getByText(/Proyección \(estimación, intervalo 80 %\)/)).toBeInTheDocument();
  });

  it('tolera errores de la API sin romper la pantalla', async () => {
    const failing = vi.fn(async (path) => { if (path === '/categorias') return []; throw new Error('Fecha inválida.'); });
    render(<AnalyticsPanel api={failing} canExport={false} />);
    // El panel y la comparación interanual muestran su propio error, sin romper la pantalla.
    expect(await screen.findAllByText('Fecha inválida.')).toHaveLength(2);
  });
});
