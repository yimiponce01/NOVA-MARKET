import { ReportStrategy } from './report-strategy.contract.js';
import { ANALYTICS_MIN_DATE, parseAnalyticsFilters } from '../analytics/analytics-filters.js';
import { dailySales, hourlySales } from '../analytics/analytics-queries.js';
import {
  anchorOf, buildProjection, historyStart, maxDate, minDate, projectedPeriods, stripInternal,
} from '../analytics/analytics-common.js';
import { buildSeries, dailyValues, round } from '../analytics/series.js';
import { addDays } from '../../utils/business-time.js';

const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

/** Bloque 2: análisis temporal por día, semana, mes y año, con periodos sin ventas. */
export class TemporalReportStrategy extends ReportStrategy {
  constructor() { super('temporal', { recordsHistory: false }); }

  async generate(rawFilters, queryExecutor, { now = new Date() } = {}) {
    const filters = parseAnalyticsFilters(rawFilters, { now });
    const anchor = anchorOf(filters);
    const queryFrom = maxDate(ANALYTICS_MIN_DATE, minDate(filters.from, historyStart(anchor), addDays(`${anchor.slice(0, 4)}-01-01`, -7)));
    const daily = await dailySales(queryExecutor, { ...filters, from: queryFrom });
    const series = buildSeries(daily, filters);
    const projection = buildProjection(daily, filters);
    const forecast = projectedPeriods(projection, filters.granularity, daily);

    // Perfil por día de la semana (promedio por día calendario, incluidos los días sin ventas).
    const values = dailyValues(daily, { ...filters, metric: 'revenue' });
    const transactions = dailyValues(daily, { ...filters, metric: 'transactions' });
    const weekday = WEEKDAYS.map((name, day) => ({ day, name, days: 0, revenue: 0, transactions: 0 }));
    values.forEach((point, index) => {
      const entry = weekday[new Date(`${point.date}T00:00:00Z`).getUTCDay()];
      entry.days += 1;
      entry.revenue += point.value;
      entry.transactions += transactions[index].value;
    });
    const weekdayProfile = weekday.map((entry) => ({
      ...entry,
      revenue: round(entry.revenue),
      averageRevenue: entry.days ? round(entry.revenue / entry.days) : null,
      averageTransactions: entry.days ? round(entry.transactions / entry.days, 1) : null,
    }));

    const hourly = await hourlySales(queryExecutor, filters);
    const hourlyProfile = Array.from({ length: 24 }, (_, hour) => {
      const rows = hourly.filter((row) => row.hour === hour);
      return {
        hour,
        transactions: rows.reduce((sum, row) => sum + row.transactions, 0),
        revenue: round(rows.reduce((sum, row) => sum + row.revenue, 0)),
      };
    });

    const complete = series.filter((period) => !period.partial && !period.empty);
    const best = complete.reduce((top, period) => (!top || period.revenue > top.revenue ? period : top), null);
    const worst = complete.reduce((low, period) => (!low || period.revenue < low.revenue ? period : low), null);

    return {
      filters: { from: filters.from, to: filters.to, granularity: filters.granularity, categoryId: filters.categoryId, productId: filters.productId },
      series,
      forecast,
      projection: { ...stripInternal(projection), revenue: { ...projection.revenue, daily: undefined }, transactions: { ...projection.transactions, daily: undefined } },
      summary: {
        periods: series.length,
        emptyPeriods: series.filter((period) => period.empty).length,
        partialPeriods: series.filter((period) => period.partial).length,
        best: best ? { period: best.period, label: best.label, revenue: best.revenue } : null,
        worst: worst ? { period: worst.period, label: worst.label, revenue: worst.revenue } : null,
      },
      weekdayProfile,
      hourlyProfile,
      rows: series.map((period) => ({
        period: period.period,
        label: period.label,
        partial: period.partial,
        empty: period.empty,
        transactions: period.transactions,
        revenue: period.revenue,
        units: period.units,
        averageTicket: period.averageTicket,
      })),
    };
  }
}
