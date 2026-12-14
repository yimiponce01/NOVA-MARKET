import { ReportStrategy } from './report-strategy.contract.js';
import { daysBetween, parseAnalyticsFilters } from '../analytics/analytics-filters.js';
import { productCatalog, productSales } from '../analytics/analytics-queries.js';
import { percentChange, round } from '../analytics/series.js';
import { businessDate } from '../../utils/business-time.js';

/** Clasificación ABC por participación acumulada en el importe. */
export const ABC_THRESHOLDS = Object.freeze({ A: 80, B: 95 });

const toLimaDate = (value) => (value ? businessDate(value instanceof Date ? value : new Date(`${String(value).replace(' ', 'T')}Z`)) : null);

function totalsByProduct(rows) {
  const totals = new Map();
  for (const row of rows) {
    const entry = totals.get(row.id) || { transactions: 0, units: 0, revenueCents: 0, lastSaleAt: null };
    entry.transactions += row.transactions;
    entry.units += row.units;
    entry.revenueCents += Math.round(row.revenue * 100);
    const last = row.lastSaleAt ? new Date(row.lastSaleAt instanceof Date ? row.lastSaleAt : `${String(row.lastSaleAt).replace(' ', 'T')}Z`) : null;
    if (last && (!entry.lastSaleAt || last > entry.lastSaleAt)) entry.lastSaleAt = last;
    totals.set(row.id, entry);
  }
  return totals;
}

/** Bloque 4: análisis por productos (ranking, ABC/Pareto, crecimiento y sin rotación). */
export class ProductAnalysisReportStrategy extends ReportStrategy {
  constructor() { super('productos-analisis', { recordsHistory: false }); }

  async generate(rawFilters, queryExecutor, { now = new Date() } = {}) {
    const filters = parseAnalyticsFilters(rawFilters, { now });
    const catalog = await productCatalog(queryExecutor, filters);
    const current = totalsByProduct(await productSales(queryExecutor, filters));
    const previous = filters.previous
      ? totalsByProduct(await productSales(queryExecutor, { ...filters, ...filters.previous }))
      : null;

    const grandTotal = catalog.reduce((sum, product) => sum + (current.get(product.id)?.revenueCents || 0), 0);
    const ranked = catalog.map((product) => {
      const sales = current.get(product.id) || { transactions: 0, units: 0, revenueCents: 0, lastSaleAt: null };
      const lastSale = sales.lastSaleAt ? toLimaDate(sales.lastSaleAt) : null;
      const previousRevenue = previous ? (previous.get(product.id)?.revenueCents || 0) / 100 : null;
      return {
        id: product.id,
        code: product.code,
        product: product.name,
        category: product.category,
        categoryId: product.categoryId,
        status: product.status,
        price: product.price,
        transactions: sales.transactions,
        units: sales.units,
        revenue: sales.revenueCents / 100,
        share: grandTotal ? round((sales.revenueCents / grandTotal) * 100, 1) : null,
        averageUnitsPerSale: sales.transactions ? round(sales.units / sales.transactions, 2) : null,
        previousRevenue,
        growth: previous ? percentChange(sales.revenueCents / 100, previousRevenue) : null,
        lastSale,
        daysSinceLastSale: lastSale ? daysBetween(lastSale, filters.to) : null,
      };
    }).sort((a, b) => b.revenue - a.revenue || b.units - a.units || a.product.localeCompare(b.product));

    let cumulative = 0;
    const rows = ranked.map((row, index) => {
      cumulative += Math.round(row.revenue * 100);
      const cumulativeShare = grandTotal ? round((cumulative / grandTotal) * 100, 1) : null;
      let abc = null;
      if (row.revenue > 0 && cumulativeShare !== null) {
        const before = grandTotal ? ((cumulative - Math.round(row.revenue * 100)) / grandTotal) * 100 : 0;
        abc = before < ABC_THRESHOLDS.A ? 'A' : before < ABC_THRESHOLDS.B ? 'B' : 'C';
      }
      return { rank: index + 1, ...row, cumulativeShare: row.revenue > 0 ? cumulativeShare : null, abc };
    });

    const withSales = rows.filter((row) => row.revenue > 0);
    const topCount = Math.max(1, Math.ceil(withSales.length * 0.2));
    const topShare = grandTotal ? round((withSales.slice(0, topCount).reduce((sum, row) => sum + Math.round(row.revenue * 100), 0) / grandTotal) * 100, 1) : null;
    const growth = rows.filter((row) => row.growth !== null);

    return {
      filters: { from: filters.from, to: filters.to, categoryId: filters.categoryId, productId: filters.productId, limit: filters.limit },
      summary: {
        products: rows.length,
        productsWithSales: withSales.length,
        productsWithoutSales: rows.length - withSales.length,
        revenue: round(grandTotal / 100),
        abc: { A: rows.filter((row) => row.abc === 'A').length, B: rows.filter((row) => row.abc === 'B').length, C: rows.filter((row) => row.abc === 'C').length },
        pareto: { topProducts: withSales.length ? topCount : 0, topShare },
        thresholds: ABC_THRESHOLDS,
        previousPeriod: filters.previous,
      },
      top: withSales.slice(0, filters.limit),
      growing: [...growth].sort((a, b) => b.growth - a.growth).slice(0, Math.min(filters.limit, 10)),
      declining: [...growth].sort((a, b) => a.growth - b.growth).filter((row) => row.growth < 0).slice(0, Math.min(filters.limit, 10)),
      withoutSales: rows.filter((row) => row.revenue === 0 && row.status === 'ACTIVO').slice(0, filters.limit),
      rows,
    };
  }
}
