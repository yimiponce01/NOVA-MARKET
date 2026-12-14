import { ReportStrategy } from './report-strategy.contract.js';
import { ANALYTICS_MIN_DATE, parseAnalyticsFilters } from '../analytics/analytics-filters.js';
import { dailySales, identifiedCustomers } from '../analytics/analytics-queries.js';
import {
  aggregateRange, anchorOf, buildProjection, emptyStreaks, historyStart, maxDate, minDate, stripInternal,
} from '../analytics/analytics-common.js';
import { percentChange, publicMetrics } from '../analytics/series.js';
import { addDays } from '../../utils/business-time.js';
import { LOYALTY_GOAL, topLoyalCustomers } from '../loyalty.service.js';

/** Bloque 1: resumen de ventas de todos los registros y proyecciones unificadas. */
export class SummaryReportStrategy extends ReportStrategy {
  constructor() { super('resumen', { recordsHistory: false }); }

  async generate(rawFilters, queryExecutor, { now = new Date() } = {}) {
    const filters = parseAnalyticsFilters(rawFilters, { now });
    const anchor = anchorOf(filters);
    const queryFrom = maxDate(ANALYTICS_MIN_DATE, minDate(
      filters.from, filters.previous?.from, historyStart(anchor), `${addDays(anchor, 1).slice(0, 4)}-01-01`,
    ));
    const daily = await dailySales(queryExecutor, { ...filters, from: queryFrom });

    const current = aggregateRange(daily, filters.from, filters.to);
    const previous = filters.previous
      ? aggregateRange(daily, filters.previous.from, filters.previous.to)
      : null;
    const streaks = emptyStreaks(current.activeDays, filters.from, filters.to);
    const customers = await identifiedCustomers(queryExecutor, filters);
    const projection = buildProjection(daily, filters);
    const loyaltyYear = Number(filters.to.slice(0, 4));
    const loyalty = (await topLoyalCustomers({ year: loyaltyYear, dataset: 'all', limit: 10, queryExecutor }))
      .map(({ demoCustomer, realPurchases, demoPurchases, ...customer }) => customer);

    const selected = publicMetrics(current.metrics);
    const before = previous ? publicMetrics(previous.metrics) : null;
    const summary = {
      ...selected,
      days: filters.days,
      activeDays: current.activeDays.size,
      ...streaks,
      identifiedCustomers: customers.customers,
      identifiedTransactions: customers.transactions,
      previousPeriod: previous ? {
        ...filters.previous,
        ...before,
        change: {
          revenue: percentChange(selected.revenue, before.revenue),
          transactions: percentChange(selected.transactions, before.transactions),
          averageTicket: percentChange(selected.averageTicket, before.averageTicket),
        },
      } : null,
    };

    const rows = [
      ['Transacciones', 'transactions'], ['Importe (S/)', 'revenue'], ['Unidades', 'units'], ['Ticket promedio (S/)', 'averageTicket'],
    ].map(([label, key]) => ({
      metric: label,
      value: selected[key],
      previousPeriod: before ? before[key] : null,
    }));
    const revenueProjection = projection.revenue;
    if (revenueProjection.status === 'ok') {
      rows.push(
        { metric: 'Proyección próximos 30 días (S/, estimado)', value: revenueProjection.next30Days.expected, previousPeriod: null },
        { metric: `Proyección cierre de mes ${revenueProjection.monthEnd.to.slice(0, 7)} (S/, estimado)`, value: revenueProjection.monthEnd.projectedTotal.expected, previousPeriod: null },
        { metric: `Proyección cierre de año ${revenueProjection.yearEnd.to.slice(0, 4)} (S/, estimado)`, value: revenueProjection.yearEnd.projectedTotal.expected, previousPeriod: null },
      );
    }

    return {
      filters: { from: filters.from, to: filters.to, categoryId: filters.categoryId, productId: filters.productId },
      summary,
      projection: stripInternal(projection),
      loyalty: { year: loyaltyYear, goal: LOYALTY_GOAL, customers: loyalty },
      rows,
    };
  }
}
