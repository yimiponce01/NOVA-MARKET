import { addDays, businessMonthRange, businessWeekStart } from '../../utils/business-time.js';
import { ANALYTICS_MIN_DATE } from './analytics-filters.js';
import { PROJECTION_LIMITATIONS, PROJECTION_RULES, projectSeries, sumProjection } from './projections.js';
import {
  addMetrics, dailyValues, emptyMetrics, enumerateDays, periodLabel, periodOf, publicMetrics, round,
} from './series.js';

export const minDate = (...dates) => dates.filter(Boolean).sort()[0];
export const maxDate = (...dates) => dates.filter(Boolean).sort().at(-1);

/**
 * Último día completo usado como base de las proyecciones: el día anterior
 * a hoy si el rango llega a hoy (el día en curso está incompleto), o `to`.
 */
export function anchorOf(filters) {
  return filters.to === filters.today ? addDays(filters.today, -1) : filters.to;
}

/** Primer día que necesitan las proyecciones (ventana del modelo). */
export function historyStart(anchor) {
  return maxDate(ANALYTICS_MIN_DATE, addDays(anchor, -(PROJECTION_RULES.windowDays - 1)));
}

/** Suma de filas diarias {date, ...} en [from, to] sobre todas las ventas. */
export function aggregateRange(daily, from, to) {
  const metrics = emptyMetrics();
  const activeDays = new Set();
  for (const row of daily) {
    if (row.date < from || row.date > to) continue;
    addMetrics(metrics, row);
    if (row.transactions > 0) activeDays.add(row.date);
  }
  return { metrics, activeDays };
}

/** Rachas de días sin ventas dentro de [from, to]. */
export function emptyStreaks(activeDays, from, to) {
  let longest = null;
  let current = null;
  let emptyDays = 0;
  for (const day of enumerateDays(from, to)) {
    if (activeDays.has(day)) { current = null; continue; }
    emptyDays += 1;
    current = current ? { ...current, to: day, days: current.days + 1 } : { from: day, to: day, days: 1 };
    if (!longest || current.days > longest.days) longest = current;
  }
  return { emptyDays, longestEmptyStreak: longest };
}

/**
 * Último día proyectado por granularidad, siempre al cierre de un periodo
 * completo: 30 días, 12 semanas, al menos 3 meses (y el resto del año) y el año.
 */
export function forecastHorizon(anchor) {
  const nextDay = addDays(anchor, 1);
  const yearEnd = `${nextDay.slice(0, 4)}-12-31`;
  return {
    day: addDays(anchor, 30),
    week: addDays(businessWeekStart(addDays(anchor, 7 * 12)), 6),
    month: maxDate(yearEnd, businessMonthRange(addDays(anchor, 92)).to),
    year: yearEnd,
  };
}

/**
 * Proyección unificada (importe y transacciones) de todas las ventas,
 * con el mismo modelo para el resumen y el análisis temporal.
 */
export function buildProjection(daily, filters) {
  const anchor = anchorOf(filters);
  const from = historyStart(anchor);
  const nextDay = addDays(anchor, 1);
  const month = businessMonthRange(nextDay);
  const year = { from: `${nextDay.slice(0, 4)}-01-01`, to: `${nextDay.slice(0, 4)}-12-31` };
  const until = maxDate(...Object.values(forecastHorizon(anchor)));
  const limitations = [...PROJECTION_LIMITATIONS];

  const metric = (name) => {
    const history = anchor >= ANALYTICS_MIN_DATE ? dailyValues(daily, { from, to: anchor, metric: name }) : [];
    const projection = projectSeries(history, { until });
    const actual = (rangeFrom, rangeTo) => {
      const values = dailyValues(daily, { from: maxDate(rangeFrom, ANALYTICS_MIN_DATE), to: minDate(rangeTo, anchor), metric: name });
      return round(values.reduce((sum, point) => sum + point.value, 0));
    };
    const target = (range) => {
      const remaining = sumProjection(projection, nextDay, range.to);
      const actualToDate = range.from <= anchor ? actual(range.from, anchor) : 0;
      return {
        from: range.from,
        to: range.to,
        actualToDate,
        projectedRemaining: remaining,
        projectedTotal: remaining ? {
          expected: round(actualToDate + remaining.expected),
          low: round(actualToDate + remaining.low),
          high: round(actualToDate + remaining.high),
        } : null,
      };
    };
    return {
      status: projection.status,
      reason: projection.reason || null,
      model: projection.model || null,
      backtest: projection.backtest || null,
      next30Days: sumProjection(projection, nextDay, addDays(anchor, 30)),
      monthEnd: target(month),
      yearEnd: target(year),
      daily: projection.daily,
      sigma: projection.sigma,
    };
  };

  const revenue = metric('revenue');
  const transactions = metric('transactions');
  return {
    estimate: true,
    anchor,
    historyFrom: from,
    method: 'Nivel de 28 días + tendencia amortiguada (84 días) + índice por día de semana; intervalo del 80 %.',
    rules: PROJECTION_RULES,
    revenue: { ...revenue, daily: revenue.daily.slice(0, 30), sigma: undefined },
    transactions: { ...transactions, daily: transactions.daily.slice(0, 30), sigma: undefined },
    limitations,
    // Uso interno: proyección diaria completa para agrupar en periodos.
    _dailyRevenue: revenue,
    _dailyTransactions: transactions,
  };
}

/** Periodos futuros proyectados con la granularidad pedida. */
export function projectedPeriods(projection, granularity, daily) {
  const revenue = projection._dailyRevenue;
  if (revenue.status !== 'ok') return [];
  const anchor = projection.anchor;
  const horizonEnd = forecastHorizon(anchor)[granularity];
  const z = PROJECTION_RULES.z80;
  const periods = new Map();
  for (const point of revenue.daily) {
    if (point.date > horizonEnd) break;
    const period = periodOf(point.date, granularity);
    if (!periods.has(period.key)) periods.set(period.key, { ...period, expected: 0, days: 0 });
    const entry = periods.get(period.key);
    entry.expected += point.expected;
    entry.days += 1;
  }
  return [...periods.values()].map((entry) => {
    const actualFrom = maxDate(entry.start, ANALYTICS_MIN_DATE);
    const actual = entry.start <= anchor
      ? aggregateRange(daily, actualFrom, anchor).metrics
      : emptyMetrics();
    const margin = z * revenue.sigma * Math.sqrt(entry.days);
    const actualRevenue = publicMetrics(actual).revenue;
    return {
      period: entry.key,
      label: periodLabel(entry.key, granularity),
      start: entry.start,
      end: entry.end,
      projected: true,
      // Parte ya registrada del periodo (hasta el ancla) + parte proyectada.
      actualRevenue,
      projectedRevenue: round(entry.expected),
      expected: round(actualRevenue + entry.expected),
      low: round(actualRevenue + Math.max(0, entry.expected - margin)),
      high: round(actualRevenue + entry.expected + margin),
      projectedDays: entry.days,
    };
  });
}

export function stripInternal(projection) {
  const { _dailyRevenue, _dailyTransactions, ...rest } = projection;
  return rest;
}
