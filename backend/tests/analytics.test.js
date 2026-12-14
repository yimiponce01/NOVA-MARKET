import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAnalyticsFilters } from '../src/services/analytics/analytics-filters.js';
import { buildSeries, dailyValues, percentChange } from '../src/services/analytics/series.js';
import { PROJECTION_RULES, projectSeries, sumProjection } from '../src/services/analytics/projections.js';
import { aggregateRange, anchorOf, buildProjection, emptyStreaks, projectedPeriods } from '../src/services/analytics/analytics-common.js';
import { loyaltyProgress, loyaltyYear, LOYALTY_GOAL } from '../src/services/loyalty.service.js';
import { addDays } from '../src/utils/business-time.js';

const NOW = new Date('2026-12-13T17:00:00Z'); // 12:00 en Lima

test('filtros: valores por defecto, límites 2025..hoy de Lima y periodo anterior', () => {
  const filters = parseAnalyticsFilters({}, { now: NOW });
  assert.deepEqual([filters.from, filters.to, filters.today, filters.granularity, filters.limit],
    ['2025-01-01', '2026-12-13', '2026-12-13', 'month', 20]);
  assert.equal('dataset' in filters, false, 'los reportes no seleccionan subconjuntos por procedencia');
  assert.equal(filters.previous, null, 'no hay periodo anterior a 2025-01-01');

  const march = parseAnalyticsFilters({ from: '2026-03-01', to: '2026-03-31' }, { now: NOW });
  assert.deepEqual(march.previous, { from: '2026-01-29', to: '2026-02-28', partial: false });
  assert.deepEqual(march.range, { start: '2026-03-01 05:00:00', end: '2026-04-01 05:00:00' });

  const clipped = parseAnalyticsFilters({ from: '2025-01-10', to: '2025-01-20' }, { now: NOW });
  assert.deepEqual(clipped.previous, { from: '2025-01-01', to: '2025-01-09', partial: true });

  for (const [raw, code] of [
    [{ from: '2024-12-31' }, 'INVALID_DATE_FILTER'],
    [{ to: '2026-12-14' }, 'INVALID_DATE_FILTER'],
    [{ from: '2026-05-02', to: '2026-05-01' }, 'INVALID_DATE_FILTER'],
    [{ from: '2026-02-30' }, 'INVALID_DATE_FILTER'],
    [{ granularity: 'hour' }, 'INVALID_ANALYTICS_FILTER'],
    [{ limit: '0' }, 'INVALID_ANALYTICS_FILTER'],
    [{ categoryId: '-3' }, 'INVALID_ANALYTICS_FILTER'],
  ]) {
    assert.throws(() => parseAnalyticsFilters(raw, { now: NOW }), (error) => error.status === 422 && error.code === code, JSON.stringify(raw));
  }
});

test('filtros: "hoy" cambia a medianoche de Lima (05:00 UTC), no a medianoche UTC', () => {
  assert.equal(parseAnalyticsFilters({}, { now: new Date('2026-01-01T04:59:59Z') }).today, '2025-12-31');
  assert.equal(parseAnalyticsFilters({}, { now: new Date('2026-01-01T05:00:00Z') }).today, '2026-01-01');
  assert.throws(() => parseAnalyticsFilters({ to: '2026-01-01' }, { now: new Date('2026-01-01T04:59:59Z') }), { code: 'INVALID_DATE_FILTER' });
});

const rows = [
  { date: '2026-03-02', transactions: 2, revenue: 10.1, units: 3 },
  { date: '2026-03-02', transactions: 5, revenue: 100.2, units: 9 },
  { date: '2026-03-16', transactions: 1, revenue: 0.2, units: 1 },
  { date: '2026-04-30', transactions: 1, revenue: 5, units: 1 },
];

test('series: semanas ISO (lunes), meses y años con periodos vacíos y parciales; todas las filas en un solo conjunto', () => {
  const weeks = buildSeries(rows, { from: '2026-03-01', to: '2026-03-20', granularity: 'week' });
  assert.deepEqual(weeks.map((w) => [w.period, w.partial, w.empty, w.transactions]), [
    ['2026-02-23', true, true, 0], // domingo 1 de marzo pertenece a la semana del lunes 23 de febrero
    ['2026-03-02', false, false, 7],
    ['2026-03-09', false, true, 0],
    ['2026-03-16', true, false, 1],
  ]);
  assert.equal(weeks[1].revenue, 110.3, 'todas las filas del día se suman');
  assert.equal('real' in weeks[1] || 'demo' in weeks[1], false, 'sin desglose por procedencia');

  const months = buildSeries(rows, { from: '2026-03-01', to: '2026-05-31', granularity: 'month' });
  assert.deepEqual(months.map((m) => [m.period, m.label, m.revenue, m.empty]), [
    ['2026-03-01', 'mar 2026', 110.5, false], ['2026-04-01', 'abr 2026', 5, false], ['2026-05-01', 'may 2026', 0, true],
  ]);
  assert.equal(months[0].activeDays, 2);

  const year = buildSeries(rows, { from: '2026-01-01', to: '2026-12-13', granularity: 'year' });
  assert.deepEqual(year.map((y) => [y.period, y.partial, y.transactions, y.revenue]), [['2026-01-01', true, 9, 115.5]]);

  const days = buildSeries(rows, { from: '2026-03-01', to: '2026-03-03', granularity: 'day' });
  assert.deepEqual(days.map((d) => d.transactions), [0, 7, 0]);
});

test('agregados: importes en céntimos sin error de coma flotante, rachas sin ventas y variación sin base', () => {
  const aggregate = aggregateRange([
    { date: '2026-01-01', transactions: 1, revenue: 0.1, units: 1 },
    { date: '2026-01-02', transactions: 1, revenue: 0.2, units: 1 },
  ], '2026-01-01', '2026-01-05');
  assert.equal(aggregate.metrics.revenueCents, 30);
  assert.deepEqual(emptyStreaks(aggregate.activeDays, '2026-01-01', '2026-01-05'), {
    emptyDays: 3, longestEmptyStreak: { from: '2026-01-03', to: '2026-01-05', days: 3 },
  });
  assert.equal(percentChange(10, 0), null);
  assert.equal(percentChange(15, 10), 50);
});

function history(days, valueOf, end = '2026-12-12') {
  return Array.from({ length: days }, (_, index) => {
    const date = addDays(end, index - days + 1);
    return { date, value: valueOf(date, index) };
  });
}
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

test('proyecciones: sin historia suficiente no se inventan valores', () => {
  const short = projectSeries(history(20, () => 100), { until: '2026-12-31' });
  assert.equal(short.status, 'insufficient_data');
  assert.deepEqual(short.daily, []);
  assert.match(short.reason, /28 días/);
  const sparse = projectSeries(history(90, (_, i) => (i % 10 === 0 ? 50 : 0)), { until: '2026-12-31' });
  assert.equal(sparse.status, 'insufficient_data');
  assert.match(sparse.reason, /14 días con ventas/);
  assert.equal(sumProjection(sparse, '2026-12-13', '2026-12-31'), null);
});

test('proyecciones: reproducen el patrón semanal estable con intervalo estrecho', () => {
  const pattern = [40, 100, 100, 100, 100, 160, 200]; // domingo..sábado
  const result = projectSeries(history(84, (date) => pattern[weekday(date)]), { until: '2026-12-26' });
  assert.equal(result.status, 'ok');
  assert.equal(result.daily.length, 14);
  for (const point of result.daily) {
    assert.ok(Math.abs(point.expected - pattern[weekday(point.date)]) < 0.5, `${point.date}: ${point.expected}`);
    assert.ok(point.low <= point.expected && point.expected <= point.high);
  }
  assert.equal(result.backtest.days, 14);
  assert.ok(result.backtest.wape < 1, `WAPE ${result.backtest.wape}`);
  const week = sumProjection(result, '2026-12-13', '2026-12-19');
  assert.ok(Math.abs(week.expected - pattern.reduce((a, b) => a + b, 0)) < 2);
});

test('proyecciones: la tendencia se amortigua y nunca proyecta ventas negativas', () => {
  const rising = projectSeries(history(84, (_, i) => 100 + i * 2), { until: '2027-12-31' });
  const last = rising.daily.at(-1).expected;
  const cap = 100 + 83 * 2 + 2 * PROJECTION_RULES.damping / (1 - PROJECTION_RULES.damping) + 30;
  assert.ok(rising.daily[0].expected > 260, 'continúa la tendencia reciente');
  assert.ok(last < cap, `amortiguada: ${last} < ${cap}`);
  const falling = projectSeries(history(84, (_, i) => Math.max(1, 300 - i * 3.5)), { until: '2027-06-30' });
  assert.ok(falling.daily.every((point) => point.expected >= 0 && point.low >= 0));
});

test('proyección unificada: ancla en el último día completo, acumulado y cierre de mes/año', () => {
  const filters = parseAnalyticsFilters({ from: '2026-01-01' }, { now: NOW });
  assert.equal(anchorOf(filters), '2026-12-12', 'el día en curso no se usa como día completo');
  const daily = history(120, () => 1, '2026-12-13').map((point) => ({ date: point.date, transactions: 1, revenue: 50, units: 2 }));
  // Una segunda fila del mismo día (otro origen) se suma al mismo conjunto.
  daily.push({ date: '2026-12-01', transactions: 9, revenue: 999, units: 9 });
  const projection = buildProjection(daily, filters);
  assert.equal(projection.estimate, true);
  assert.equal(projection.revenue.status, 'ok');
  assert.equal(projection.revenue.monthEnd.actualToDate, 12 * 50 + 999, 'acumulado del 1 al 12 de diciembre con todas las filas, sin el día en curso');
  assert.equal(projection.revenue.monthEnd.projectedRemaining.days, 19);
  assert.equal('basis' in projection, false);
  assert.equal(projection.revenue.yearEnd.to, '2026-12-31');
  assert.ok(projection.limitations.some((text) => /estimación/.test(text)));

  assert.ok(projection.limitations.every((text) => !/DEMO/.test(text)));

  const months = projectedPeriods(projection, 'month', daily);
  assert.equal(months[0].period, '2026-12-01');
  assert.equal(months[0].actualRevenue, 1599);
  assert.equal(months[0].projected, true);
  assert.ok(months.length >= 3);
});

test('fidelización: meta 500 por año comercial de Lima', () => {
  assert.equal(LOYALTY_GOAL, 500);
  assert.deepEqual(loyaltyProgress(499), { purchases: 499, goal: 500, remaining: 1, reached: false, progress: 99.8 });
  assert.deepEqual(loyaltyProgress(500), { purchases: 500, goal: 500, remaining: 0, reached: true, progress: 100 });
  assert.equal(loyaltyYear(new Date('2027-01-01T04:59:59Z')), 2026);
  assert.equal(loyaltyYear(new Date('2027-01-01T05:00:00Z')), 2027);
});

test('dailyValues rellena días sin ventas con cero y suma todas las filas del día', () => {
  const values = dailyValues(rows, { from: '2026-03-01', to: '2026-03-03', metric: 'revenue' });
  assert.deepEqual(values, [{ date: '2026-03-01', value: 0 }, { date: '2026-03-02', value: 110.3 }, { date: '2026-03-03', value: 0 }]);
});

test('comparación interanual: fecha equivalente, 29/02 y variación sin base engañosa', async () => {
  const { sameDayPreviousYear, compareAmounts } = await import('../src/services/reports/year-over-year-report.strategy.js');
  assert.equal(sameDayPreviousYear('2026-03-15'), '2025-03-15');
  assert.equal(sameDayPreviousYear('2026-01-01'), '2025-01-01');
  assert.equal(sameDayPreviousYear('2028-02-29'), '2027-02-28', '29/02 se compara con 28/02');
  assert.deepEqual(compareAmounts(850, 620), { difference: 230, variation: 37.1, trend: 'up' });
  assert.deepEqual(compareAmounts(0.3, 0.1), { difference: 0.2, variation: 200, trend: 'up' }, 'céntimos exactos');
  assert.deepEqual(compareAmounts(537, 764.6), { difference: -227.6, variation: -29.77, trend: 'down' });
  assert.deepEqual(compareAmounts(100, 100), { difference: 0, variation: 0, trend: 'flat' });
  assert.deepEqual(compareAmounts(693.7, 0), { difference: 693.7, variation: null, trend: 'no_base' });
  assert.deepEqual(compareAmounts(0, 0), { difference: 0, variation: null, trend: 'no_base' });
});
