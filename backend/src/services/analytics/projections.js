import { addDays } from '../../utils/business-time.js';
import { daysBetween } from './analytics-filters.js';
import { round } from './series.js';

/**
 * Proyecciones estadísticas de ventas. Son estimaciones: nunca se guardan ni
 * se presentan como ventas registradas.
 *
 * Modelo (aditivo-multiplicativo simple, explicable):
 *   nivel        media diaria de los últimos 28 días completos;
 *   tendencia    pendiente por mínimos cuadrados de los últimos 84 días,
 *                amortiguada (phi = 0.98 por día) para no extrapolar sin límite;
 *   estacionalidad índice por día de la semana (media del día / media global),
 *                normalizado a promedio 1; con menos de 3 muestras vale 1.
 *   esperado(d) = max(0, nivel + tendencia acumulada) * índice(día de semana)
 *   intervalo 80 %: +-1.2816 * sigma de los residuos (diario) y
 *                   +-1.2816 * sigma * sqrt(n) para sumas de n días.
 * Si no hay historia suficiente se devuelve insufficient_data sin números.
 */
export const PROJECTION_RULES = Object.freeze({
  windowDays: 84,
  levelDays: 28,
  minHistoryDays: 28,
  minActiveDays: 14,
  backtestDays: 14,
  damping: 0.98,
  z80: 1.2816,
  minWeekdaySamples: 3,
});

const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

function fitModel(history) {
  const { windowDays, levelDays, minWeekdaySamples } = PROJECTION_RULES;
  const window = history.slice(-windowDays);
  const n = window.length;
  const values = window.map((point) => Number(point.value) || 0);

  const days = window.map((point) => weekday(point.date));
  const ols = (series) => {
    const meanX = (n - 1) / 2;
    const meanY = series.reduce((sum, value) => sum + value, 0) / n;
    let covariance = 0;
    let variance = 0;
    series.forEach((value, position) => {
      covariance += (position - meanX) * (value - meanY);
      variance += (position - meanX) ** 2;
    });
    const slope = variance ? covariance / variance : 0;
    return { slope, intercept: meanY - slope * meanX };
  };

  // 1) Tendencia preliminar; 2) índice por día de semana sobre la serie sin
  // tendencia (ratio valor / recta); 3) tendencia y nivel sobre la serie
  // desestacionalizada. Así la tendencia no confunde el patrón semanal y viceversa.
  // Dos pasadas: la segunda recalcula el índice contra la tendencia ya
  // desestacionalizada (la primera recta está sesgada por el propio patrón).
  let trendLine = ols(values);
  let index = Array(7).fill(1);
  let deseasonalized = values;
  for (let pass = 0; pass < 2; pass += 1) {
    const sums = Array(7).fill(0);
    const counts = Array(7).fill(0);
    values.forEach((value, position) => {
      const fitted = trendLine.intercept + trendLine.slope * position;
      if (fitted > 0) { sums[days[position]] += value / fitted; counts[days[position]] += 1; }
    });
    index = sums.map((sum, day) => (counts[day] >= minWeekdaySamples ? sum / counts[day] : 1));
    const average = index.reduce((sum, value) => sum + value, 0) / 7;
    index = index.map((value) => (average > 0 ? value / average : 1));
    deseasonalized = values.map((value, position) => (index[days[position]] > 0 ? value / index[days[position]] : value));
    trendLine = ols(deseasonalized);
  }
  const { slope } = trendLine;
  const levelSpan = Math.min(levelDays, n);
  const level = deseasonalized.slice(-levelSpan).reduce((sum, value) => sum + value, 0) / levelSpan;
  // El nivel corresponde al centro del bloque; se lleva al último día con la pendiente.
  const levelAtEnd = level + slope * ((levelSpan - 1) / 2);

  const expectedAt = (date, stepsAhead) => {
    const { damping } = PROJECTION_RULES;
    const trend = stepsAhead > 0 ? slope * damping * (1 - damping ** stepsAhead) / (1 - damping) : 0;
    return Math.max(0, levelAtEnd + trend) * index[weekday(date)];
  };

  // Residuos dentro de la muestra (bloque del nivel) para el intervalo.
  const residuals = window.slice(-levelSpan).map((point, offset) => {
    const stepsFromEnd = offset - (levelSpan - 1);
    const fitted = Math.max(0, levelAtEnd + slope * stepsFromEnd) * index[weekday(point.date)];
    return (Number(point.value) || 0) - fitted;
  });
  const sigma = residuals.length > 1
    ? Math.sqrt(residuals.reduce((sum, residual) => sum + residual ** 2, 0) / (residuals.length - 1))
    : 0;

  return { level, levelAtEnd, slope, index, sigma, window: { from: window[0].date, to: window[n - 1].date, days: n }, expectedAt };
}

function sufficiency(history) {
  const { minHistoryDays, minActiveDays } = PROJECTION_RULES;
  const activeDays = history.filter((point) => Number(point.value) > 0).length;
  if (history.length < minHistoryDays) {
    return `Se necesitan al menos ${minHistoryDays} días completos de historia; hay ${history.length}.`;
  }
  const recentActive = history.slice(-PROJECTION_RULES.windowDays).filter((point) => Number(point.value) > 0).length;
  if (recentActive < minActiveDays) {
    return `Se necesitan al menos ${minActiveDays} días con ventas en los últimos ${PROJECTION_RULES.windowDays}; hay ${recentActive} (${activeDays} en toda la historia).`;
  }
  return null;
}

/** Error porcentual ponderado (WAPE) prediciendo los últimos 14 días con la historia previa. */
function backtest(history) {
  const { backtestDays, minHistoryDays } = PROJECTION_RULES;
  if (history.length < minHistoryDays + backtestDays) return null;
  const training = history.slice(0, -backtestDays);
  if (sufficiency(training)) return null;
  const model = fitModel(training);
  const actual = history.slice(-backtestDays);
  let error = 0;
  let total = 0;
  actual.forEach((point, offset) => {
    const value = Number(point.value) || 0;
    error += Math.abs(value - model.expectedAt(point.date, offset + 1));
    total += value;
  });
  return { days: backtestDays, wape: total > 0 ? round((error / total) * 100, 1) : null };
}

/**
 * Proyecta una serie diaria completa (con ceros) hasta `until` (inclusive).
 * history: [{date, value}] ascendente; el último elemento es el día ancla.
 */
export function projectSeries(history, { until }) {
  const reason = sufficiency(history);
  const anchor = history.length ? history[history.length - 1].date : null;
  if (reason) return { status: 'insufficient_data', reason, anchor, daily: [] };
  const model = fitModel(history);
  const horizon = Math.max(0, daysBetween(anchor, until));
  const z = PROJECTION_RULES.z80;
  const daily = [];
  for (let step = 1; step <= horizon; step += 1) {
    const date = addDays(anchor, step);
    const expected = model.expectedAt(date, step);
    daily.push({
      date,
      expected: round(expected),
      low: round(Math.max(0, expected - z * model.sigma)),
      high: round(expected + z * model.sigma),
    });
  }
  return {
    status: 'ok',
    anchor,
    model: {
      levelPerDay: round(model.level),
      trendPerDay: round(model.slope, 4),
      weekdayIndex: model.index.map((value) => round(value, 3)),
      residualSigma: round(model.sigma),
      window: model.window,
    },
    backtest: backtest(history),
    daily,
    sigma: model.sigma,
  };
}

/** Suma de la proyección diaria entre dos fechas (inclusive) con su intervalo del 80 %. */
export function sumProjection(projection, from, to) {
  if (projection.status !== 'ok') return null;
  const days = projection.daily.filter((point) => point.date >= from && point.date <= to);
  const expected = days.reduce((sum, point) => sum + point.expected, 0);
  const margin = PROJECTION_RULES.z80 * projection.sigma * Math.sqrt(days.length);
  return { days: days.length, expected: round(expected), low: round(Math.max(0, expected - margin)), high: round(expected + margin) };
}

export const PROJECTION_LIMITATIONS = Object.freeze([
  'Es una estimación estadística, no una venta registrada; no se guarda en la base de datos.',
  'Supone que el patrón reciente (nivel, tendencia amortiguada y día de la semana) continúa; no anticipa feriados, campañas, quiebres de stock ni cambios de precio.',
  'El intervalo del 80 % asume errores diarios independientes; en la práctica la incertidumbre puede ser mayor, sobre todo a fin de año.',
  'El día en curso se proyecta completo: sus ventas parciales no se suman al acumulado para no contarlas dos veces.',
]);
