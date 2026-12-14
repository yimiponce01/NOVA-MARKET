import { AppError } from './AppError.js';

/**
 * Tiempo comercial de NOVA MARKET (America/Lima).
 *
 * Semántica de los datos (verificada en PostgreSQL 16 Docker, TimeZone=UTC):
 * las columnas históricas TIMESTAMP (sin zona) se llenan con DEFAULT NOW()
 * en una sesión UTC, por lo que guardan la hora UTC "de pared". El pool fija
 * la sesión en UTC (database.js) para que Supabase y Docker escriban igual.
 *
 * Por eso:
 *  - un día comercial de Lima [D 00:00, D+1 00:00) equivale al rango UTC
 *    [D 05:00, D+1 05:00), que se pasa como parámetro ::timestamp y permite
 *    usar índices sobre la columna;
 *  - para agrupar por día/hora de Lima se suma el desfase como INTERVAL.
 *
 * Perú no aplica horario de verano desde 1994 (America/Lima = UTC-5 fijo).
 * El módulo lo comprueba al cargar: si alguien configura una zona con horario
 * de verano, falla en lugar de calcular días incorrectos.
 */
export const BUSINESS_TIME_ZONE = 'America/Lima';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function utcOffsetMinutes(timeZone, at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at).map(({ type, value }) => [type, value]));
  const localAsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((localAsUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

const januaryOffset = utcOffsetMinutes(BUSINESS_TIME_ZONE, new Date(Date.UTC(2026, 0, 15, 12)));
const julyOffset = utcOffsetMinutes(BUSINESS_TIME_ZONE, new Date(Date.UTC(2026, 6, 15, 12)));
if (januaryOffset !== julyOffset) {
  throw new Error(`${BUSINESS_TIME_ZONE} tiene horario de verano; el cálculo de días comerciales requiere un desfase fijo.`);
}

/** Desfase de Lima respecto de UTC en minutos (-300). */
export const BUSINESS_UTC_OFFSET_MINUTES = januaryOffset;
// Aritmética de intervalos estándar (PostgreSQL 16 y Supabase): no depende de
// AT TIME ZONE ni de la base de zonas horarias del servidor.
const OFFSET_SQL = BUSINESS_UTC_OFFSET_MINUTES < 0
  ? `- INTERVAL '${-BUSINESS_UTC_OFFSET_MINUTES} minutes'`
  : `+ INTERVAL '${BUSINESS_UTC_OFFSET_MINUTES} minutes'`;

/** Expresión SQL: TIMESTAMP UTC sin zona -> hora local de Lima sin zona. */
export const businessLocalSql = (column) => `(${column} ${OFFSET_SQL})`;
/** Expresión SQL: día comercial (DATE) de una columna TIMESTAMP UTC. */
export const businessDateSql = (column) => `(${column} ${OFFSET_SQL})::date`;
/** Expresión SQL: hora (0-23) de Lima de una columna TIMESTAMP UTC. */
export const businessHourSql = (column) => `EXTRACT(HOUR FROM ${column} ${OFFSET_SQL})`;

const pad = (value) => String(value).padStart(2, '0');
const isoDate = (date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

/** Fecha comercial actual (o de un instante) en Lima: AAAA-MM-DD. */
export function businessDate(at = new Date()) {
  return isoDate(new Date(at.getTime() + BUSINESS_UTC_OFFSET_MINUTES * 60_000));
}

export function isBusinessDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  return isoDate(new Date(`${value}T00:00:00Z`)) === value;
}

export function addDays(date, days) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return isoDate(next);
}

/** Inicio del día comercial D expresado como TIMESTAMP UTC sin zona. */
export function businessDayStartUtc(date) {
  const start = new Date(Date.parse(`${date}T00:00:00Z`) - BUSINESS_UTC_OFFSET_MINUTES * 60_000);
  return `${isoDate(start)} ${pad(start.getUTCHours())}:${pad(start.getUTCMinutes())}:00`;
}

function parseFilterDate(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (!isBusinessDate(value)) {
    throw new AppError(`El filtro ${field} debe ser una fecha válida AAAA-MM-DD.`, 422, 'INVALID_DATE_FILTER');
  }
  return value;
}

/**
 * Convierte un filtro de días comerciales {from, to} (ambos inclusivos) en
 * límites UTC sin zona: start <= columna < end.
 */
export function businessRangeUtc({ from, to } = {}) {
  const fromDate = parseFilterDate(from, 'from');
  const toDate = parseFilterDate(to, 'to');
  if (fromDate && toDate && fromDate > toDate) {
    throw new AppError('El filtro from no puede ser posterior a to.', 422, 'INVALID_DATE_FILTER');
  }
  return {
    start: fromDate ? businessDayStartUtc(fromDate) : null,
    end: toDate ? businessDayStartUtc(addDays(toDate, 1)) : null,
  };
}

/**
 * Añade a `where` las condiciones de rango comercial sobre `column`.
 * Devuelve los mismos arrays para encadenar.
 */
export function pushBusinessRange(where, params, column, filters) {
  const { start, end } = businessRangeUtc(filters);
  if (start) { params.push(start); where.push(`${column} >= $${params.length}::timestamp`); }
  if (end) { params.push(end); where.push(`${column} < $${params.length}::timestamp`); }
  return { where, params };
}

/** Lunes de la semana comercial (ISO) que contiene la fecha. */
export function businessWeekStart(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

/** Primer día del mes comercial que contiene la fecha. */
export const businessMonthStart = (date) => `${date.slice(0, 7)}-01`;

/** Rango [primer día, último día] del mes comercial que contiene la fecha. */
export function businessMonthRange(date) {
  const from = businessMonthStart(date);
  const [year, month] = from.split('-').map(Number);
  const nextMonth = month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`;
  return { from, to: addDays(nextMonth, -1) };
}
