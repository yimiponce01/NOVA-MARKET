import { ReportStrategy } from './report-strategy.contract.js';
import { ANALYTICS_MIN_DATE } from '../analytics/analytics-filters.js';
import { firstSaleDate, hourlySales, salesTotals } from '../analytics/analytics-queries.js';
import { fromCents, percentChange, round, toCents } from '../analytics/series.js';
import { AppError } from '../../utils/AppError.js';
import {
  BUSINESS_UTC_OFFSET_MINUTES, addDays, businessDate, businessDayStartUtc, isBusinessDate,
} from '../../utils/business-time.js';

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const weekdayOf = (date) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const pad = (value) => String(value).padStart(2, '0');

/** Instante como TIMESTAMP UTC sin zona (formato de venta.fecha_hora). */
function utcTimestamp(at) {
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())} ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}:${pad(at.getUTCSeconds())}`;
}
const startMs = (date) => Date.parse(`${businessDayStartUtc(date).replace(' ', 'T')}Z`);

/**
 * Fecha equivalente del año anterior: mismo mes y día. El 29 de febrero, que no
 * existe en el año anterior, se compara con el 28 de febrero.
 */
export function sameDayPreviousYear(date) {
  const [year, month, day] = date.split('-').map(Number);
  const candidate = `${year - 1}-${pad(month)}-${pad(day)}`;
  return isBusinessDate(candidate) ? candidate : `${year - 1}-${pad(month)}-${pad(day - 1)}`;
}

/** Comparación de importes en céntimos; sin porcentaje cuando la base es 0. */
export function compareAmounts(current, previous) {
  const difference = fromCents(toCents(current) - toCents(previous));
  // Dos decimales; null cuando el año anterior es 0 (sin base de comparación).
  const variation = toCents(previous) === 0 ? null : round(((toCents(current) - toCents(previous)) / toCents(previous)) * 100, 2);
  let trend = 'flat';
  if (variation === null) trend = 'no_base';
  else if (difference > 0) trend = 'up';
  else if (difference < 0) trend = 'down';
  return { difference, variation, trend };
}

function parseDate(raw, today) {
  const date = raw.date === undefined || raw.date === '' ? today : raw.date;
  if (!isBusinessDate(date)) throw new AppError('El filtro date debe ser una fecha válida AAAA-MM-DD.', 422, 'INVALID_DATE_FILTER');
  if (date < ANALYTICS_MIN_DATE) throw new AppError(`La comparación está disponible desde ${ANALYTICS_MIN_DATE}.`, 422, 'INVALID_DATE_FILTER');
  if (date > today) throw new AppError('La fecha no puede ser posterior a la fecha actual de Lima.', 422, 'INVALID_DATE_FILTER');
  return date;
}

const ticket = (totals) => (totals.transactions ? round(totals.revenue / totals.transactions) : null);

/**
 * Comparación interanual: ventas pagadas de un día comercial de Lima frente al
 * mismo día del año anterior, sobre todas las ventas registradas.
 */
export class YearOverYearReportStrategy extends ReportStrategy {
  constructor() { super('interanual', { recordsHistory: false }); }

  async generate(rawFilters = {}, queryExecutor, { now = new Date() } = {}) {
    const today = businessDate(now);
    const date = parseDate(rawFilters, today);
    const previousDate = sameDayPreviousYear(date);
    const inProgress = date === today;
    const historyStart = await firstSaleDate(queryExecutor);

    const dayRange = (day) => ({ start: businessDayStartUtc(day), end: businessDayStartUtc(addDays(day, 1)) });
    const current = await salesTotals(queryExecutor, dayRange(date));
    const previous = await salesTotals(queryExecutor, dayRange(previousDate));
    const hasHistory = (day) => Boolean(historyStart) && day >= historyStart;
    const status = (day, totals, running) => {
      if (running) return 'in_progress';
      if (!hasHistory(day)) return 'no_history';
      return totals.transactions ? 'complete' : 'no_sales';
    };

    // Día en curso: también se compara con el año anterior hasta la misma hora de Lima.
    let sameTime = null;
    if (inProgress) {
      const elapsed = Math.max(0, now.getTime() - startMs(date));
      const until = new Date(now.getTime() + BUSINESS_UTC_OFFSET_MINUTES * 60_000);
      const previousUntil = await salesTotals(queryExecutor, {
        start: businessDayStartUtc(previousDate),
        end: utcTimestamp(new Date(startMs(previousDate) + elapsed)),
      });
      sameTime = {
        until: `${pad(until.getUTCHours())}:${pad(until.getUTCMinutes())}`,
        previousRevenue: round(previousUntil.revenue),
        previousTransactions: previousUntil.transactions,
        ...compareAmounts(current.revenue, previousUntil.revenue),
      };
    }

    // Secuencial: el ejecutor puede ser un único cliente dentro de una transacción.
    const currentHours = await hourlySales(queryExecutor, { from: date, to: date });
    const previousHours = await hourlySales(queryExecutor, { from: previousDate, to: previousDate });
    let currentRunning = 0;
    let previousRunning = 0;
    const hourly = Array.from({ length: 24 }, (_, hour) => {
      const sold = currentHours.find((row) => row.hour === hour)?.revenue || 0;
      const before = previousHours.find((row) => row.hour === hour)?.revenue || 0;
      currentRunning += toCents(sold);
      previousRunning += toCents(before);
      return {
        hour,
        current: round(sold),
        previous: round(before),
        currentCumulative: fromCents(currentRunning),
        previousCumulative: fromCents(previousRunning),
      };
    });

    const day = (value, totals, running) => ({
      date: value,
      weekday: weekdayOf(value),
      status: status(value, totals, running),
      transactions: totals.transactions,
      revenue: round(totals.revenue),
      units: totals.units,
      averageTicket: ticket(totals),
    });
    const currentDay = day(date, current, inProgress);
    const previousDay = { ...day(previousDate, previous, false), adjustedFrom: previousDate.slice(5) !== date.slice(5) ? `${previousDate.slice(0, 4)}${date.slice(4)}` : null };
    const comparison = {
      ...compareAmounts(current.revenue, previous.revenue),
      transactions: { difference: current.transactions - previous.transactions, variation: percentChange(current.transactions, previous.transactions) },
      partial: inProgress,
    };

    const notes = [
      'Ventas en estado PAGADA de todas las ventas registradas; fechas comerciales de Lima (America/Lima).',
      'Se compara el mismo día y mes del año anterior; el día de la semana puede ser distinto.',
    ];
    if (inProgress) notes.unshift(`Comparación parcial: el día seleccionado está en curso (registrado hasta las ${sameTime.until} de Lima).`);
    if (previousDay.adjustedFrom) notes.push('El 29 de febrero se compara con el 28 de febrero del año anterior.');
    if (previousDay.status === 'no_history') notes.push(`El ${previousDate} es anterior al inicio del historial de ventas (${historyStart || 'sin ventas'}): no hay registros para esa fecha.`);

    return {
      filters: { date },
      historyStart,
      current: currentDay,
      previous: previousDay,
      comparison,
      sameTime,
      hourly,
      notes,
      rows: [
        { period: 'Día seleccionado', date, weekday: currentDay.weekday, status: currentDay.status, transactions: current.transactions, revenue: currentDay.revenue, units: current.units },
        { period: 'Mismo día del año anterior', date: previousDate, weekday: previousDay.weekday, status: previousDay.status, transactions: previous.transactions, revenue: previousDay.revenue, units: previous.units },
        { period: 'Diferencia', date: null, weekday: null, status: comparison.trend, transactions: comparison.transactions.difference, revenue: comparison.difference, units: current.units - previous.units },
      ],
    };
  }
}
