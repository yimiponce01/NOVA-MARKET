import { addDays, businessMonthRange, businessWeekStart } from '../../utils/business-time.js';

/** Importes en céntimos enteros para sumar sin errores de coma flotante. */
export const toCents = (value) => Math.round(Number(value || 0) * 100);
export const fromCents = (cents) => Math.round(cents) / 100;
export const round = (value, digits = 2) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export const emptyMetrics = () => ({ transactions: 0, revenueCents: 0, units: 0 });

export function addMetrics(target, source) {
  target.transactions += Number(source.transactions || 0);
  target.revenueCents += source.revenueCents ?? toCents(source.revenue);
  target.units += Number(source.units || 0);
  return target;
}

/** Métricas públicas: importes en soles con 2 decimales y ticket promedio. */
export function publicMetrics(metrics) {
  return {
    transactions: metrics.transactions,
    revenue: fromCents(metrics.revenueCents),
    units: metrics.units,
    averageTicket: metrics.transactions ? round(metrics.revenueCents / metrics.transactions / 100) : null,
  };
}

/** Todos los días comerciales de [from, to]. */
export function enumerateDays(from, to) {
  const days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** Periodo natural (completo) que contiene la fecha. */
export function periodOf(date, granularity) {
  if (granularity === 'day') return { key: date, start: date, end: date };
  if (granularity === 'week') {
    const start = businessWeekStart(date);
    return { key: start, start, end: addDays(start, 6) };
  }
  if (granularity === 'month') {
    const { from, to } = businessMonthRange(date);
    return { key: from, start: from, end: to };
  }
  const year = date.slice(0, 4);
  return { key: `${year}-01-01`, start: `${year}-01-01`, end: `${year}-12-31` };
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export function periodLabel(start, granularity) {
  const [year, month, day] = start.split('-');
  if (granularity === 'day') return `${day}/${month}/${year}`;
  if (granularity === 'week') return `Sem. ${day}/${month}/${year}`;
  if (granularity === 'month') return `${MONTHS[Number(month) - 1]} ${year}`;
  return year;
}

/**
 * Agrupa filas diarias {date, transactions, revenue, units} en periodos de la
 * granularidad pedida, rellenando los periodos sin ventas. Todas las ventas
 * registradas forman un único conjunto de datos.
 */
export function buildSeries(dailyRows, { from, to, granularity }) {
  const periods = new Map();
  for (const day of enumerateDays(from, to)) {
    const period = periodOf(day, granularity);
    if (!periods.has(period.key)) {
      periods.set(period.key, { ...period, days: 0, metrics: emptyMetrics(), active: new Set() });
    }
    periods.get(period.key).days += 1;
  }
  for (const row of dailyRows) {
    const date = String(row.date).slice(0, 10);
    if (date < from || date > to) continue;
    const entry = periods.get(periodOf(date, granularity).key);
    addMetrics(entry.metrics, row);
    if (Number(row.transactions) > 0) entry.active.add(date);
  }
  return [...periods.values()].map((entry) => ({
    period: entry.key,
    label: periodLabel(entry.key, granularity),
    start: entry.start,
    end: entry.end,
    // Periodo cortado por el filtro (no comparable con uno completo).
    partial: entry.start < from || entry.end > to,
    days: entry.days,
    activeDays: entry.active.size,
    empty: entry.metrics.transactions === 0,
    ...publicMetrics(entry.metrics),
  }));
}

/** Serie diaria completa (con ceros) de una métrica sobre todas las ventas. */
export function dailyValues(dailyRows, { from, to, metric = 'revenue' }) {
  const byDay = new Map(enumerateDays(from, to).map((day) => [day, emptyMetrics()]));
  for (const row of dailyRows) {
    const date = String(row.date).slice(0, 10);
    if (!byDay.has(date)) continue;
    addMetrics(byDay.get(date), row);
  }
  return [...byDay.entries()].map(([date, metrics]) => ({
    date,
    value: metric === 'revenue' ? fromCents(metrics.revenueCents) : metrics[metric],
  }));
}

/** Variación porcentual; null cuando la base es 0 (no se inventa un porcentaje). */
export function percentChange(current, previous) {
  if (previous === null || previous === undefined || previous === 0) return null;
  return round(((current - previous) / previous) * 100, 1);
}
