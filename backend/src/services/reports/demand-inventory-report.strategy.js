import { ReportStrategy } from './report-strategy.contract.js';
import { ANALYTICS_MIN_DATE, daysBetween, parseAnalyticsFilters } from '../analytics/analytics-filters.js';
import { activeLots, pendingAlerts, productCatalog, productDailyUnits } from '../analytics/analytics-queries.js';
import { maxDate } from '../analytics/analytics-common.js';
import { enumerateDays, periodOf, periodLabel, round } from '../analytics/series.js';
import { addDays } from '../../utils/business-time.js';

/**
 * Supuestos del análisis de demanda. Son parámetros de cálculo de este reporte,
 * no reglas de inventario: el reporte no modifica stock, mínimos ni alertas.
 */
export const DEMAND_ASSUMPTIONS = Object.freeze({
  recentDays: 28,
  historyDays: 84,
  leadTimeDays: 7,
  reviewDays: 7,
  serviceLevelZ: 1.65,
  riskCoverageDays: 7,
  excessCoverageDays: 120,
  expiryHorizonDays: 60,
});

function classify({ stock, minimumStock, averageDaily, coverageDays }) {
  if (stock === null) return 'SIN_INVENTARIO';
  if (stock === 0) return 'AGOTADO';
  if (minimumStock !== null && stock <= minimumStock) return 'BAJO_MINIMO';
  if (averageDaily === 0) return 'SIN_DEMANDA';
  if (coverageDays < DEMAND_ASSUMPTIONS.riskCoverageDays) return 'RIESGO_QUIEBRE';
  if (coverageDays > DEMAND_ASSUMPTIONS.excessCoverageDays) return 'EXCESO';
  return 'OK';
}

/** Bloque 5: demanda e inventario (cobertura, quiebre estimado, reposición sugerida y vencimientos). */
export class DemandInventoryReportStrategy extends ReportStrategy {
  constructor() { super('demanda-inventario', { recordsHistory: false }); }

  async generate(rawFilters, queryExecutor, { now = new Date() } = {}) {
    const filters = parseAnalyticsFilters(rawFilters, { now });
    const a = DEMAND_ASSUMPTIONS;
    // La demanda se mide sobre días completos que terminan en `to` (ayer si to es hoy).
    const anchor = filters.to === filters.today ? addDays(filters.today, -1) : filters.to;
    const historyFrom = maxDate(ANALYTICS_MIN_DATE, addDays(anchor, -(a.historyDays - 1)));
    const recentFrom = maxDate(ANALYTICS_MIN_DATE, addDays(anchor, -(a.recentDays - 1)));
    const historyDays = anchor >= historyFrom ? daysBetween(historyFrom, anchor) + 1 : 0;
    const recentDays = anchor >= recentFrom ? daysBetween(recentFrom, anchor) + 1 : 0;

    const catalog = await productCatalog(queryExecutor, filters);
    const units = historyDays
      ? await productDailyUnits(queryExecutor, { from: historyFrom, to: anchor, categoryId: filters.categoryId, productId: filters.productId })
      : [];
    const lots = await activeLots(queryExecutor, filters);
    const alerts = await pendingAlerts(queryExecutor);

    const byProduct = new Map();
    for (const row of units) {
      const days = byProduct.get(row.id) || new Map();
      days.set(row.date, (days.get(row.date) || 0) + row.units);
      byProduct.set(row.id, days);
    }
    const historyDates = historyDays ? enumerateDays(historyFrom, anchor) : [];

    const rows = catalog.map((product) => {
      const days = byProduct.get(product.id) || new Map();
      const series = historyDates.map((date) => days.get(date) || 0);
      const recent = series.slice(-recentDays);
      const recentUnits = recent.reduce((sum, value) => sum + value, 0);
      const historyUnits = series.reduce((sum, value) => sum + value, 0);
      const averageDaily = recentDays ? recentUnits / recentDays : 0;
      const historyAverage = historyDays ? historyUnits / historyDays : 0;
      const deviation = series.length > 1
        ? Math.sqrt(series.reduce((sum, value) => sum + (value - historyAverage) ** 2, 0) / (series.length - 1))
        : 0;
      const safetyStock = Math.ceil(a.serviceLevelZ * deviation * Math.sqrt(a.leadTimeDays));
      const reorderPoint = Math.ceil(averageDaily * a.leadTimeDays) + safetyStock;
      const stock = product.stock;
      const coverageDays = stock !== null && averageDaily > 0 ? stock / averageDaily : null;
      const suggestedOrder = stock === null || averageDaily === 0
        ? 0
        : Math.max(0, Math.ceil(reorderPoint + averageDaily * a.reviewDays - stock));

      // Riesgo de vencimiento (FEFO): demanda esperada consumida lote por lote.
      let consumedBefore = 0;
      const productLots = lots.filter((lot) => lot.id === product.id).map((lot) => {
        const daysToExpiry = daysBetween(filters.today, lot.expiresOn);
        const sellable = Math.max(0, averageDaily * Math.max(0, daysToExpiry) - consumedBefore);
        const atRisk = Math.max(0, Math.round(lot.quantity - sellable));
        consumedBefore += Math.min(lot.quantity, averageDaily * Math.max(0, daysToExpiry));
        return { lot: lot.lot, expiresOn: lot.expiresOn, daysToExpiry, quantity: lot.quantity, unitsAtRisk: atRisk };
      });
      const expiring = productLots.filter((lot) => lot.daysToExpiry <= a.expiryHorizonDays);

      return {
        id: product.id,
        code: product.code,
        product: product.name,
        category: product.category,
        status: classify({ stock, minimumStock: product.minimumStock, averageDaily, coverageDays }),
        stock,
        minimumStock: product.minimumStock,
        unitsLast28Days: recentUnits,
        unitsLast84Days: historyUnits,
        averageDailyDemand: round(averageDaily, 2),
        demandDeviation: round(deviation, 2),
        coverageDays: coverageDays === null ? null : round(coverageDays, 1),
        estimatedStockout: coverageDays === null ? null : addDays(anchor, Math.floor(coverageDays)),
        safetyStock,
        reorderPoint,
        suggestedOrder,
        pendingAlerts: alerts.get(product.id) || 0,
        lotsExpiringSoon: expiring.length,
        unitsAtRiskOfExpiry: expiring.reduce((sum, lot) => sum + lot.unitsAtRisk, 0),
        lots: productLots,
      };
    }).sort((x, y) => (x.coverageDays ?? Infinity) - (y.coverageDays ?? Infinity) || y.averageDailyDemand - x.averageDailyDemand);

    // Demanda semanal total (unidades) de la ventana, para el gráfico.
    const weekly = new Map();
    historyDates.forEach((date) => {
      const period = periodOf(date, 'week');
      const entry = weekly.get(period.key) || { period: period.key, label: periodLabel(period.key, 'week'), units: 0, days: 0, partial: false };
      entry.days += 1;
      entry.partial = period.start < historyFrom || period.end > anchor;
      weekly.set(period.key, entry);
    });
    for (const row of units) {
      if (!catalog.some((product) => product.id === row.id)) continue;
      weekly.get(periodOf(row.date, 'week').key).units += row.units;
    }

    const count = (status) => rows.filter((row) => row.status === status).length;
    return {
      filters: { to: filters.to, categoryId: filters.categoryId, productId: filters.productId },
      window: { anchor, recent: { from: recentFrom, to: anchor, days: recentDays }, history: { from: historyFrom, to: anchor, days: historyDays } },
      assumptions: DEMAND_ASSUMPTIONS,
      limitations: [
        'Análisis consultivo: no modifica stock, mínimos, alertas ni órdenes de compra.',
        `Tiempo de reposición supuesto de ${a.leadTimeDays} días y revisión cada ${a.reviewDays} días; ajústalos a cada proveedor antes de comprar.`,
        'La demanda se estima con ventas pagadas; no considera ventas perdidas por falta de stock.',
        'El stock y los lotes son los actuales; la cobertura se calcula desde el último día completo.',
      ],
      summary: {
        products: rows.length,
        atRisk: count('RIESGO_QUIEBRE'),
        outOfStock: count('AGOTADO'),
        belowMinimum: count('BAJO_MINIMO'),
        noDemand: count('SIN_DEMANDA'),
        excess: count('EXCESO'),
        ok: count('OK'),
        suggestedOrderUnits: rows.reduce((sum, row) => sum + row.suggestedOrder, 0),
        unitsAtRiskOfExpiry: rows.reduce((sum, row) => sum + row.unitsAtRiskOfExpiry, 0),
      },
      weeklyDemand: [...weekly.values()],
      rows: rows.map(({ lots: productLots, ...row }) => ({ ...row, nextExpiry: productLots[0]?.expiresOn || null })),
      lots: rows.flatMap((row) => row.lots.map((lot) => ({ productId: row.id, product: row.product, ...lot }))),
    };
  }
}
