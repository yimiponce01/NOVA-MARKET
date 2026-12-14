import { businessDateSql, businessHourSql, businessRangeUtc } from '../../utils/business-time.js';

/**
 * Consultas de agregación para los reportes de análisis.
 *
 * Compatibilidad: solo SQL estándar disponible en PostgreSQL 16 (Docker) y en
 * PostgreSQL de Supabase. Sin date_trunc, to_char ni AT TIME ZONE: se agrupa por
 * día comercial de Lima (desfase fijo) y las semanas, meses y años se arman en
 * JavaScript, lo que además rellena los periodos sin ventas.
 *
 * Todas las ventas registradas forman un único conjunto de datos: ninguna
 * consulta filtra ni agrupa por la procedencia del registro.
 */
const saleDay = businessDateSql('v.fecha_hora');

function rangeWhere(where, params, range, column = 'v.fecha_hora') {
  if (range.start) { params.push(range.start); where.push(`${column} >= $${params.length}::timestamp`); }
  if (range.end) { params.push(range.end); where.push(`${column} < $${params.length}::timestamp`); }
}

function productWhere(where, params, { categoryId, productId }) {
  if (categoryId) { params.push(categoryId); where.push(`p.id_categoria = $${params.length}`); }
  if (productId) { params.push(productId); where.push(`p.id_producto = $${params.length}`); }
}

const toDateString = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));

/**
 * Ventas pagadas por día comercial.
 * Sin filtro de producto: transacciones e importe desde venta.total.
 * Con filtro de categoría o producto: desde las líneas que coinciden.
 */
export async function dailySales(execute, { from, to, categoryId = null, productId = null }) {
  const range = businessRangeUtc({ from, to });
  const filtered = Boolean(categoryId || productId);
  const params = [];
  const where = [`v.estado = 'PAGADA'`];
  rangeWhere(where, params, range);

  const lineWhere = [...where];
  const lineParams = [...params];
  productWhere(lineWhere, lineParams, { categoryId, productId });
  const lines = await execute(`SELECT ${saleDay} AS date,
      COUNT(DISTINCT v.id_venta)::int AS transactions, SUM(d.subtotal) AS revenue, SUM(d.cantidad)::int AS units
    FROM venta v JOIN detalle_venta d ON d.id_venta = v.id_venta JOIN producto p ON p.id_producto = d.id_producto
    WHERE ${lineWhere.join(' AND ')}
    GROUP BY ${saleDay}`, lineParams);
  const normalize = (row) => ({
    date: toDateString(row.date),
    transactions: Number(row.transactions || 0), revenue: Number(row.revenue || 0), units: Number(row.units || 0),
  });
  if (filtered) return lines.rows.map(normalize);

  const sales = await execute(`SELECT ${saleDay} AS date,
      COUNT(*)::int AS transactions, SUM(v.total) AS revenue
    FROM venta v WHERE ${where.join(' AND ')}
    GROUP BY ${saleDay}`, params);
  const units = new Map(lines.rows.map((row) => [toDateString(row.date), Number(row.units || 0)]));
  return sales.rows.map((row) => normalize({ ...row, units: units.get(toDateString(row.date)) || 0 }));
}

/** Ventas pagadas por hora de Lima (0-23). */
export async function hourlySales(execute, { from, to }) {
  const range = businessRangeUtc({ from, to });
  const params = [];
  const where = [`v.estado = 'PAGADA'`];
  rangeWhere(where, params, range);
  const hour = businessHourSql('v.fecha_hora');
  const result = await execute(`SELECT ${hour} AS hour,
      COUNT(*)::int AS transactions, SUM(v.total) AS revenue
    FROM venta v WHERE ${where.join(' AND ')}
    GROUP BY ${hour}`, params);
  return result.rows.map((row) => ({
    hour: Number(row.hour), transactions: Number(row.transactions), revenue: Number(row.revenue || 0),
  }));
}

/** Totales por producto en un rango. */
export async function productSales(execute, { from, to, categoryId = null, productId = null }) {
  const range = businessRangeUtc({ from, to });
  const params = [];
  const where = [`v.estado = 'PAGADA'`];
  rangeWhere(where, params, range);
  productWhere(where, params, { categoryId, productId });
  const result = await execute(`SELECT d.id_producto AS id,
      COUNT(DISTINCT v.id_venta)::int AS transactions, SUM(d.cantidad)::int AS units, SUM(d.subtotal) AS revenue,
      MAX(v.fecha_hora) AS "lastSaleAt"
    FROM venta v JOIN detalle_venta d ON d.id_venta = v.id_venta JOIN producto p ON p.id_producto = d.id_producto
    WHERE ${where.join(' AND ')}
    GROUP BY d.id_producto`, params);
  return result.rows.map((row) => ({
    id: Number(row.id), transactions: Number(row.transactions),
    units: Number(row.units || 0), revenue: Number(row.revenue || 0), lastSaleAt: row.lastSaleAt,
  }));
}

/** Unidades vendidas por día y producto (demanda). */
export async function productDailyUnits(execute, { from, to, categoryId = null, productId = null }) {
  const range = businessRangeUtc({ from, to });
  const params = [];
  const where = [`v.estado = 'PAGADA'`];
  rangeWhere(where, params, range);
  productWhere(where, params, { categoryId, productId });
  const result = await execute(`SELECT ${saleDay} AS date, d.id_producto AS id,
      SUM(d.cantidad)::int AS units
    FROM venta v JOIN detalle_venta d ON d.id_venta = v.id_venta JOIN producto p ON p.id_producto = d.id_producto
    WHERE ${where.join(' AND ')}
    GROUP BY ${saleDay}, d.id_producto`, params);
  return result.rows.map((row) => ({ date: toDateString(row.date), id: Number(row.id), units: Number(row.units || 0) }));
}

/** Importe y unidades por día y categoría. */
export async function categoryDailySales(execute, { from, to, categoryId = null }) {
  const range = businessRangeUtc({ from, to });
  const params = [];
  const where = [`v.estado = 'PAGADA'`];
  rangeWhere(where, params, range);
  productWhere(where, params, { categoryId });
  const result = await execute(`SELECT ${saleDay} AS date, p.id_categoria AS id,
      COUNT(DISTINCT v.id_venta)::int AS transactions, SUM(d.cantidad)::int AS units, SUM(d.subtotal) AS revenue
    FROM venta v JOIN detalle_venta d ON d.id_venta = v.id_venta JOIN producto p ON p.id_producto = d.id_producto
    WHERE ${where.join(' AND ')}
    GROUP BY ${saleDay}, p.id_categoria`, params);
  return result.rows.map((row) => ({
    date: toDateString(row.date), id: Number(row.id),
    transactions: Number(row.transactions), units: Number(row.units || 0), revenue: Number(row.revenue || 0),
  }));
}

/** Catálogo con categoría y stock del producto. */
export async function productCatalog(execute, { categoryId = null, productId = null } = {}) {
  const params = [];
  const where = ['TRUE'];
  productWhere(where, params, { categoryId, productId });
  const result = await execute(`SELECT p.id_producto AS id, p.codigo_barra AS code, p.nombre AS name, p.precio_venta AS price,
      p.estado AS status, c.id_categoria AS "categoryId", c.nombre AS category,
      i.stock_actual AS stock, i.stock_minimo AS "minimumStock", i.stock_maximo AS "maximumStock"
    FROM producto p JOIN categoria c ON c.id_categoria = p.id_categoria
    LEFT JOIN inventario i ON i.id_producto = p.id_producto
    WHERE ${where.join(' AND ')} ORDER BY p.nombre, p.id_producto`, params);
  return result.rows.map((row) => ({
    ...row, id: Number(row.id), price: Number(row.price), categoryId: Number(row.categoryId),
    stock: row.stock === null ? null : Number(row.stock), minimumStock: row.minimumStock === null ? null : Number(row.minimumStock),
    maximumStock: row.maximumStock === null ? null : Number(row.maximumStock),
  }));
}

export async function categoryCatalog(execute) {
  const result = await execute(`SELECT c.id_categoria AS id, c.nombre AS name,
      COUNT(p.id_producto)::int AS products
    FROM categoria c LEFT JOIN producto p ON p.id_categoria = c.id_categoria
    GROUP BY c.id_categoria, c.nombre ORDER BY c.nombre`);
  return result.rows.map((row) => ({ id: Number(row.id), name: row.name, products: Number(row.products) }));
}

/** Lotes vigentes por producto (para riesgo de vencimiento). */
export async function activeLots(execute, { categoryId = null, productId = null } = {}) {
  const params = [];
  const where = [`l.estado = 'VIGENTE'`];
  productWhere(where, params, { categoryId, productId });
  const result = await execute(`SELECT l.id_producto AS id, l.numero_lote AS lot, l.fecha_vencimiento AS "expiresOn", l.cantidad AS quantity
    FROM lote l JOIN producto p ON p.id_producto = l.id_producto
    WHERE ${where.join(' AND ')} ORDER BY l.fecha_vencimiento, l.id_lote`, params);
  return result.rows.map((row) => ({ id: Number(row.id), lot: row.lot, expiresOn: toDateString(row.expiresOn), quantity: Number(row.quantity) }));
}

export async function pendingAlerts(execute) {
  const result = await execute(`SELECT id_producto AS id, COUNT(*)::int AS alerts FROM alerta_stock
    WHERE estado = 'PENDIENTE' GROUP BY id_producto`);
  return new Map(result.rows.map((row) => [Number(row.id), Number(row.alerts)]));
}

/** Clientes identificados en ventas pagadas del rango. */
export async function identifiedCustomers(execute, { from, to }) {
  const range = businessRangeUtc({ from, to });
  const params = [];
  const where = [`v.estado = 'PAGADA'`, 'v.id_cliente IS NOT NULL'];
  rangeWhere(where, params, range);
  const result = await execute(`SELECT COUNT(DISTINCT v.id_cliente)::int AS customers,
      COUNT(*)::int AS transactions
    FROM venta v WHERE ${where.join(' AND ')}`, params);
  const row = result.rows[0] || {};
  return { customers: Number(row.customers || 0), transactions: Number(row.transactions || 0) };
}

/**
 * Totales de ventas pagadas en [start, end) (TIMESTAMP UTC sin zona).
 * Importe desde venta.total; unidades desde sus líneas.
 */
export async function salesTotals(execute, { start, end }) {
  const sales = await execute(`SELECT COUNT(*)::int AS transactions, COALESCE(SUM(v.total), 0) AS revenue
    FROM venta v WHERE v.estado = 'PAGADA' AND v.fecha_hora >= $1::timestamp AND v.fecha_hora < $2::timestamp`, [start, end]);
  const units = await execute(`SELECT COALESCE(SUM(d.cantidad), 0)::int AS units
    FROM venta v JOIN detalle_venta d ON d.id_venta = v.id_venta
    WHERE v.estado = 'PAGADA' AND v.fecha_hora >= $1::timestamp AND v.fecha_hora < $2::timestamp`, [start, end]);
  return {
    transactions: Number(sales.rows[0]?.transactions || 0),
    revenue: Number(sales.rows[0]?.revenue || 0),
    units: Number(units.rows[0]?.units || 0),
  };
}

/** Día comercial (Lima) de la primera venta registrada, en cualquier estado; null si no hay ventas. */
export async function firstSaleDate(execute) {
  const result = await execute(`SELECT MIN(${saleDay}) AS first FROM venta v`);
  const value = result.rows[0]?.first;
  return value ? toDateString(value) : null;
}
