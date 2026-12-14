import { AppError } from '../../utils/AppError.js';
import { addDays, businessDate, businessRangeUtc, isBusinessDate } from '../../utils/business-time.js';

/** Primer día comercial disponible para el análisis histórico. */
export const ANALYTICS_MIN_DATE = '2025-01-01';
export const GRANULARITIES = Object.freeze(['day', 'week', 'month', 'year']);

const invalid = (message) => new AppError(message, 422, 'INVALID_ANALYTICS_FILTER');

function optionalId(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw invalid(`El filtro ${field} debe ser un entero positivo.`);
  return number;
}

function dateFilter(value, field, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (!isBusinessDate(value)) {
    throw new AppError(`El filtro ${field} debe ser una fecha válida AAAA-MM-DD.`, 422, 'INVALID_DATE_FILTER');
  }
  return value;
}

/** Días entre dos fechas AAAA-MM-DD (to - from). */
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Valida y normaliza los filtros de los reportes de análisis.
 * Las fechas son días comerciales de Lima, ambos inclusivos, entre
 * ANALYTICS_MIN_DATE y hoy (Lima).
 */
export function parseAnalyticsFilters(raw = {}, { now = new Date() } = {}) {
  const today = businessDate(now);
  const from = dateFilter(raw.from, 'from', ANALYTICS_MIN_DATE);
  const to = dateFilter(raw.to, 'to', today);
  if (from < ANALYTICS_MIN_DATE) {
    throw new AppError(`El análisis está disponible desde ${ANALYTICS_MIN_DATE}.`, 422, 'INVALID_DATE_FILTER');
  }
  if (to > today) {
    throw new AppError('El filtro to no puede ser posterior a la fecha actual de Lima.', 422, 'INVALID_DATE_FILTER');
  }
  if (from > to) throw new AppError('El filtro from no puede ser posterior a to.', 422, 'INVALID_DATE_FILTER');

  const granularity = raw.granularity || 'month';
  if (!GRANULARITIES.includes(granularity)) throw invalid(`granularity debe ser uno de: ${GRANULARITIES.join(', ')}.`);
  const limit = raw.limit === undefined || raw.limit === '' ? 20 : Number(raw.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('limit debe ser un entero entre 1 y 100.');

  const length = daysBetween(from, to) + 1;
  const previousTo = addDays(from, -1);
  const previousFrom = addDays(from, -length);
  const previous = previousTo >= ANALYTICS_MIN_DATE
    ? { from: previousFrom < ANALYTICS_MIN_DATE ? ANALYTICS_MIN_DATE : previousFrom, to: previousTo }
    : null;
  if (previous) previous.partial = previous.from !== previousFrom;

  return {
    from, to, today, granularity, limit, days: length,
    categoryId: optionalId(raw.categoryId, 'categoryId'),
    productId: optionalId(raw.productId, 'productId'),
    previous,
    range: businessRangeUtc({ from, to }),
  };
}
