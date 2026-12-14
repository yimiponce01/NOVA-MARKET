import { query } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { businessDate, businessRangeUtc, isBusinessDate } from '../utils/business-time.js';
import { getSale } from './sales.service.js';
import { notDeletedSaleSql } from './sale-deletion.service.js';

/**
 * Historial de ventas (solo lectura). El administrador consulta todas las
 * ventas; el cajero solo las que registró (misma regla que getSale).
 * Por defecto muestra solo ventas reales; DEMO se pide explícitamente.
 */
const DATASETS = { real: 'v.id_lote_demo IS NULL', demo: 'v.id_lote_demo IS NOT NULL', all: 'TRUE' };
const STATUSES = ['EN_PROCESO', 'PAGADA', 'ANULADA'];
const money = (value) => Math.round(Number(value || 0) * 100) / 100;
export const asBoolean = (value) => value === true || value === 't' || value === 'true';

/**
 * Ítems, unidades, métodos de pago y comprobante de un conjunto de ventas
 * (consultas por lote con IN, sin LATERAL, válidas en PostgreSQL 16/17).
 */
export async function saleSummaries(ids, queryExecutor = query) {
  const summary = new Map(ids.map((id) => [Number(id), { items: 0, units: 0, methods: new Set(), receipt: null }]));
  if (!ids.length) return summary;
  // Ids enteros obtenidos de la propia consulta: se validan y se insertan como lista literal.
  const list = ids.map((id) => {
    if (!Number.isSafeInteger(Number(id))) throw new AppError('Identificador de venta no válido.', 500, 'INTERNAL_ERROR');
    return Number(id);
  }).join(',');
  const [lines, payments, receipts] = await Promise.all([
    queryExecutor(`SELECT id_venta, COUNT(*)::int AS items, SUM(cantidad)::int AS units FROM detalle_venta
      WHERE id_venta IN (${list}) GROUP BY id_venta`),
    queryExecutor(`SELECT DISTINCT id_venta, metodo_pago FROM pago WHERE id_venta IN (${list}) AND estado = 'APROBADO'`),
    queryExecutor(`SELECT id_venta, id_comprobante, tipo, serie, numero FROM comprobante WHERE id_venta IN (${list}) ORDER BY id_comprobante`),
  ]);
  for (const row of lines.rows) Object.assign(summary.get(Number(row.id_venta)), { items: Number(row.items), units: Number(row.units || 0) });
  for (const row of payments.rows) summary.get(Number(row.id_venta)).methods.add(row.metodo_pago);
  for (const row of receipts.rows) {
    const entry = summary.get(Number(row.id_venta));
    if (!entry.receipt) entry.receipt = { type: row.tipo, serie: String(row.serie).trim(), numero: row.numero };
  }
  return summary;
}

export function mapSaleRow(row, summary) {
  const extra = summary.get(Number(row.id)) || { items: 0, units: 0, methods: new Set(), receipt: null };
  return {
    id: Number(row.id),
    date: row.fecha_hora,
    businessDate: row.fecha_hora instanceof Date ? businessDate(row.fecha_hora) : null,
    total: money(row.total),
    status: row.estado,
    demo: asBoolean(row.demo),
    cashRegister: row.caja,
    items: extra.items,
    units: extra.units,
    paymentMethods: [...extra.methods].sort().join(', ') || null,
    receipt: extra.receipt,
  };
}

export function scopeUser(user) {
  return user?.role === 'ADMINISTRADOR' ? null : user?.sub;
}

export async function listSales(filters = {}, { userId = null, queryExecutor = query } = {}) {
  const dataset = filters.dataset || 'real';
  if (!DATASETS[dataset]) throw new AppError('Conjunto de datos no válido.', 422, 'INVALID_SALES_FILTER');
  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const params = [];
  // Las ventas eliminadas desde el historial no se listan ni se contabilizan.
  const where = [DATASETS[dataset], notDeletedSaleSql('v')];
  if (userId) { params.push(userId); where.push(`v.id_usuario = $${params.length}`); }
  if (filters.status) {
    if (!STATUSES.includes(filters.status)) throw new AppError('Estado no válido.', 422, 'INVALID_SALES_FILTER');
    params.push(filters.status); where.push(`v.estado = $${params.length}`);
  }
  if (filters.customerId) {
    const id = Number(filters.customerId);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('Cliente no válido.', 422, 'INVALID_SALES_FILTER');
    params.push(id); where.push(`v.id_cliente = $${params.length}`);
  }
  for (const value of [filters.from, filters.to]) {
    if (value && !isBusinessDate(value)) throw new AppError('Las fechas deben tener formato AAAA-MM-DD.', 422, 'INVALID_DATE_FILTER');
  }
  if (filters.from && filters.to && filters.from > filters.to) throw new AppError('La fecha inicial no puede ser posterior a la final.', 422, 'INVALID_DATE_FILTER');
  const { start, end } = businessRangeUtc({ from: filters.from, to: filters.to });
  if (start) { params.push(start); where.push(`v.fecha_hora >= $${params.length}::timestamp`); }
  if (end) { params.push(end); where.push(`v.fecha_hora < $${params.length}::timestamp`); }
  const search = String(filters.q || '').trim();
  if (search) {
    if (/^\d+$/.test(search) && search.length <= 12) {
      params.push(Number(search), `%${search}%`);
      where.push(`(v.id_venta = $${params.length - 1} OR COALESCE(cl.dni,'') LIKE $${params.length})`);
    } else {
      params.push(`%${search}%`);
      const like = `$${params.length}`;
      where.push(`(CONCAT(cl.nombre,' ',COALESCE(cl.apellido,'')) ILIKE ${like}
        OR v.id_venta IN (SELECT id_venta FROM comprobante WHERE CONCAT(serie,'-',numero) ILIKE ${like}))`);
    }
  }
  const from = `FROM venta v
    JOIN caja ca ON ca.id_caja = v.id_caja
    JOIN usuario u ON u.id_usuario = v.id_usuario
    LEFT JOIN cliente cl ON cl.id_cliente = v.id_cliente`;
  const [rows, totals] = await Promise.all([
    queryExecutor(`SELECT v.id_venta AS id, v.fecha_hora, v.total, v.estado, (v.id_lote_demo IS NOT NULL) AS demo,
        ca.codigo AS caja, CONCAT(u.nombre,' ',u.apellido) AS cajero, cl.id_cliente, CONCAT(cl.nombre,' ',COALESCE(cl.apellido,'')) AS cliente, cl.dni
      ${from} WHERE ${where.join(' AND ')} ORDER BY v.fecha_hora DESC, v.id_venta DESC LIMIT ${limit} OFFSET ${offset}`, params),
    queryExecutor(`SELECT COUNT(*)::int AS total, SUM(CASE WHEN v.estado = 'PAGADA' THEN 1 ELSE 0 END)::int AS paid,
        COALESCE(SUM(CASE WHEN v.estado = 'PAGADA' THEN v.total ELSE 0 END), 0) AS amount
      ${from} WHERE ${where.join(' AND ')}`, params),
  ]);
  const summary = await saleSummaries(rows.rows.map((row) => Number(row.id)), queryExecutor);
  return {
    dataset,
    total: Number(totals.rows[0].total),
    paid: Number(totals.rows[0].paid || 0),
    amount: money(totals.rows[0].amount),
    limit,
    offset,
    rows: rows.rows.map((row) => ({
      ...mapSaleRow(row, summary),
      cashier: row.cajero,
      customer: row.id_cliente ? { id: Number(row.id_cliente), name: row.cliente.trim(), dni: row.dni ? String(row.dni).trim() : null } : null,
    })),
  };
}

/** Detalle de una venta del historial (ítems, pagos y comprobante), con su cliente. */
export async function saleDetail(id, { userId = null, queryExecutor = query } = {}) {
  const hidden = await queryExecutor(`SELECT 1 FROM venta v WHERE v.id_venta = $1 AND ${notDeletedSaleSql('v')}`, [id]);
  if (!hidden.rowCount) throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');
  const sale = await getSale(id, userId, { query: queryExecutor });
  const extra = await queryExecutor(`SELECT (v.id_lote_demo IS NOT NULL) AS demo, cl.id_cliente,
      CONCAT(cl.nombre,' ',COALESCE(cl.apellido,'')) AS cliente, cl.dni
    FROM venta v LEFT JOIN cliente cl ON cl.id_cliente = v.id_cliente WHERE v.id_venta = $1`, [id]);
  const row = extra.rows[0];
  return {
    ...sale,
    demo: asBoolean(row.demo),
    customer: row.id_cliente ? { id: Number(row.id_cliente), name: row.cliente.trim(), dni: row.dni ? String(row.dni).trim() : null } : null,
  };
}
