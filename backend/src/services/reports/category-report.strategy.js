import { ReportStrategy } from './report-strategy.contract.js';
import { parseAnalyticsFilters } from '../analytics/analytics-filters.js';
import { categoryCatalog, categoryDailySales } from '../analytics/analytics-queries.js';
import { minDate } from '../analytics/analytics-common.js';
import {
  addMetrics, buildSeries, emptyMetrics, percentChange, publicMetrics, round,
} from '../analytics/series.js';

/** Bloque 3: análisis por categorías (participación, crecimiento y evolución). */
export class CategoryReportStrategy extends ReportStrategy {
  constructor() { super('categorias', { recordsHistory: false }); }

  async generate(rawFilters, queryExecutor, { now = new Date() } = {}) {
    const filters = parseAnalyticsFilters(rawFilters, { now });
    const categories = await categoryCatalog(queryExecutor);
    const daily = await categoryDailySales(queryExecutor, {
      from: minDate(filters.from, filters.previous?.from), to: filters.to, categoryId: filters.categoryId,
    });

    const totals = new Map(categories.map((category) => [category.id, {
      current: emptyMetrics(), previous: emptyMetrics(), daily: [],
    }]));
    for (const row of daily) {
      const entry = totals.get(row.id);
      if (!entry) continue;
      if (row.date >= filters.from) {
        addMetrics(entry.current, row);
        entry.daily.push(row);
      } else if (filters.previous && row.date >= filters.previous.from && row.date <= filters.previous.to) {
        addMetrics(entry.previous, row);
      }
    }

    const grandTotal = [...totals.values()].reduce((sum, entry) => sum + entry.current.revenueCents, 0);
    const rows = categories
      .filter((category) => !filters.categoryId || category.id === filters.categoryId)
      .map((category) => {
        const entry = totals.get(category.id);
        const selected = publicMetrics(entry.current);
        const previous = filters.previous ? publicMetrics(entry.previous) : null;
        return {
          id: category.id,
          category: category.name,
          products: category.products,
          transactions: selected.transactions,
          units: selected.units,
          revenue: selected.revenue,
          share: grandTotal ? round((entry.current.revenueCents / grandTotal) * 100, 1) : null,
          averageUnitPrice: selected.units ? round(selected.revenue / selected.units) : null,
          previousRevenue: previous ? previous.revenue : null,
          growth: previous ? percentChange(selected.revenue, previous.revenue) : null,
        };
      })
      .sort((a, b) => b.revenue - a.revenue || a.category.localeCompare(b.category));

    // Evolución por periodo de las 6 categorías principales; el resto se agrupa.
    const top = rows.filter((row) => row.revenue > 0).slice(0, 6);
    const topIds = new Set(top.map((row) => row.id));
    const periodSeries = top.map((row) => ({
      id: row.id,
      category: row.category,
      points: buildSeries(totals.get(row.id).daily, filters).map((period) => ({
        period: period.period, label: period.label, partial: period.partial, revenue: period.revenue, units: period.units,
      })),
    }));
    const others = [...totals.entries()].filter(([id]) => !topIds.has(id)).flatMap(([, entry]) => entry.daily);
    if (others.length) {
      periodSeries.push({
        id: null,
        category: 'Otras categorías',
        points: buildSeries(others, filters).map((period) => ({
          period: period.period, label: period.label, partial: period.partial, revenue: period.revenue, units: period.units,
        })),
      });
    }

    return {
      filters: { from: filters.from, to: filters.to, granularity: filters.granularity, categoryId: filters.categoryId },
      summary: {
        categories: rows.length,
        categoriesWithSales: rows.filter((row) => row.transactions > 0).length,
        revenue: round(grandTotal / 100),
        previousPeriod: filters.previous,
      },
      series: periodSeries,
      rows,
    };
  }
}
