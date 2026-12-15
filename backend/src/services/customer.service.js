import { query, transaction } from '../config/database.js';
import { insertAuditRecord } from '../repositories/audit.repository.js';
import { AppError } from '../utils/AppError.js';
import { businessDate, businessDateSql, businessRangeUtc, isBusinessDate } from '../utils/business-time.js';
import { LOYALTY_GOAL, loyaltyProgress, loyaltyTotal, loyaltyYear } from './loyalty.service.js';
import { asBoolean, mapSaleRow, saleSummaries } from './sales-history.service.js';
import { notDeletedSaleSql } from './sale-deletion.service.js';

/**
 * Módulo de clientes: consulta, alta y edición, con estadísticas de compra
 * calculadas siempre desde PostgreSQL (ventas PAGADAS asociadas al cliente).
 * El contador anual se calcula por año comercial de Lima: al cambiar de año
 * empieza en 0 sin borrar el historial de años anteriores.
 * Los ajustes DEMO (ajuste_compras_demo, migración 016) suman al contador de
 * fidelidad (loyaltyTotal) y se informan aparte; nunca a ventas, importes ni reportes.
 * Los clientes DEMO (id_lote_demo) son de solo lectura: pertenecen a su lote.
 */
const DATASET_CONDITION = {
  real: 'c.id_lote_demo IS NULL',
  demo: 'c.id_lote_demo IS NOT NULL',
  all: 'TRUE',
};
const STATUSES = ['ACTIVO', 'INACTIVO'];

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const text = (value) => (value === null || value === undefined ? null : String(value).trim() || null);
const dateText = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

function mapCustomer(row) {
  const yearTotal = loyaltyTotal(row.year_purchases, row.year_demo_adjustment);
  return {
    id: Number(row.id),
    name: row.nombre,
    surname: row.apellido,
    fullName: [row.nombre, row.apellido].filter(Boolean).join(' '),
    dni: text(row.dni),
    ruc: text(row.ruc),
    phone: row.telefono,
    email: row.correo,
    address: row.direccion,
    type: row.tipo_cliente,
    status: row.estado,
    birthDate: dateText(row.fecha_nacimiento),
    verified: asBoolean(row.datos_verificados),
    demo: asBoolean(row.demo),
    stats: {
      purchases: Number(row.purchases || 0),
      amount: money(row.amount),
      firstPurchase: row.first_purchase || null,
      lastPurchase: row.last_purchase || null,
      // Contador mostrado = compras reales del año + ajuste DEMO (ficticio).
      yearPurchases: yearTotal.purchases,
      yearRegisteredPurchases: yearTotal.registeredPurchases,
      yearDemoAdjustment: yearTotal.demoAdjustment,
    },
  };
}

// El ajuste DEMO del año es como máximo una fila por cliente (UNIQUE).
// Totales por cliente (ventas PAGADAS); el contador del año usa el rango comercial de Lima.
const STATS_SQL = (yearStartParam, yearEndParam, yearParam, customerParam = null) => `
  LEFT JOIN (
    SELECT v.id_cliente, COUNT(*)::int AS purchases, COALESCE(SUM(v.total), 0) AS amount,
      MIN(v.fecha_hora) AS first_purchase, MAX(v.fecha_hora) AS last_purchase,
      SUM(CASE WHEN v.fecha_hora >= ${yearStartParam}::timestamp AND v.fecha_hora < ${yearEndParam}::timestamp THEN 1 ELSE 0 END)::int AS year_purchases
    FROM venta v WHERE v.estado = 'PAGADA' AND v.id_cliente IS NOT NULL${customerParam ? ` AND v.id_cliente = ${customerParam}` : ''}
    GROUP BY v.id_cliente
  ) s ON s.id_cliente = c.id_cliente
  LEFT JOIN ajuste_compras_demo a ON a.id_cliente = c.id_cliente AND a.anio = ${yearParam}`;

const SELECT_CUSTOMER = `c.id_cliente AS id, c.nombre, c.apellido, c.dni, c.ruc, c.telefono, c.correo, c.direccion,
  c.tipo_cliente, c.estado, c.fecha_nacimiento, c.datos_verificados, (c.id_lote_demo IS NOT NULL) AS demo,
  s.purchases, s.amount, s.first_purchase, s.last_purchase, s.year_purchases,
  a.cantidad AS year_demo_adjustment`;

function yearBounds(year) {
  return businessRangeUtc({ from: `${year}-01-01`, to: `${year}-12-31` });
}

/** Listado con búsqueda (nombre, apellido, DNI o RUC), conjunto real/DEMO y orden. */
export async function listCustomers(filters = {}, { now = new Date(), queryExecutor = query } = {}) {
  const dataset = filters.dataset || 'all';
  if (!DATASET_CONDITION[dataset]) throw new AppError('Conjunto de datos no válido.', 422, 'INVALID_CUSTOMER_FILTER');
  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const year = loyaltyYear(now);
  const { start, end } = yearBounds(year);
  const params = [start, end, year];
  const where = [DATASET_CONDITION[dataset]];
  const search = text(filters.q);
  if (search) {
    params.push(`%${search}%`);
    where.push(`(c.nombre ILIKE $${params.length} OR COALESCE(c.apellido,'') ILIKE $${params.length}
      OR CONCAT(c.nombre,' ',COALESCE(c.apellido,'')) ILIKE $${params.length}
      OR COALESCE(c.dni,'') LIKE $${params.length} OR COALESCE(c.ruc,'') LIKE $${params.length})`);
  }
  if (filters.status) {
    if (!STATUSES.includes(filters.status)) throw new AppError('Estado no válido.', 422, 'INVALID_CUSTOMER_FILTER');
    params.push(filters.status);
    where.push(`c.estado = $${params.length}`);
  }
  const orders = {
    name: 'c.nombre, c.apellido, c.id_cliente',
    purchases: 'COALESCE(s.purchases, 0) DESC, c.id_cliente',
    amount: 'COALESCE(s.amount, 0) DESC, c.id_cliente',
    recent: 's.last_purchase DESC NULLS LAST, c.id_cliente',
    year: 'COALESCE(s.year_purchases, 0) + COALESCE(a.cantidad, 0) DESC, c.id_cliente',
  };
  const order = orders[filters.sort || 'name'];
  if (!order) throw new AppError('Orden no válido.', 422, 'INVALID_CUSTOMER_FILTER');
  const countParams = params.slice(3);
  const countWhere = where.map((condition) => condition.replace(/\$(\d+)/g, (_, n) => `$${Number(n) - 3}`));
  const [rows, total] = await Promise.all([
    queryExecutor(`SELECT ${SELECT_CUSTOMER}
      FROM (SELECT * FROM cliente c WHERE ${where.join(' AND ')}) c ${STATS_SQL('$1', '$2', '$3')}
      ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, params),
    queryExecutor(`SELECT COUNT(*)::int AS total FROM cliente c WHERE ${countWhere.join(' AND ')}`, countParams),
  ]);
  return { year, goal: LOYALTY_GOAL, total: Number(total.rows[0].total), limit, offset, rows: rows.rows.map(mapCustomer) };
}

async function findCustomer(id, { year, queryExecutor }) {
  const { start, end } = yearBounds(year);
  const result = await queryExecutor(`SELECT ${SELECT_CUSTOMER} FROM cliente c ${STATS_SQL('$2', '$3', '$4')} WHERE c.id_cliente = $1`, [id, start, end, year]);
  if (!result.rowCount) throw new AppError('Cliente no encontrado.', 404, 'CUSTOMER_NOT_FOUND');
  return mapCustomer(result.rows[0]);
}

/** Ficha del cliente: datos, totales, compras por año comercial y contador del año actual. */
export async function getCustomer(id, { now = new Date(), queryExecutor = query } = {}) {
  const year = loyaltyYear(now);
  const customer = await findCustomer(id, { year, queryExecutor });
  const day = businessDateSql('v.fecha_hora');
  // Agregado por día comercial y luego por año en JS (mismo criterio de fecha que los reportes).
  const daily = await queryExecutor(`SELECT ${day} AS date, COUNT(*)::int AS purchases, COALESCE(SUM(v.total), 0) AS amount,
      SUM(CASE WHEN v.id_lote_demo IS NULL THEN 1 ELSE 0 END)::int AS real_purchases
    FROM venta v WHERE v.id_cliente = $1 AND v.estado = 'PAGADA' GROUP BY ${day}`, [id]);
  const totals = new Map();
  for (const row of daily.rows) {
    const key = Number(dateText(row.date).slice(0, 4));
    const entry = totals.get(key) || { year: key, purchases: 0, cents: 0, realPurchases: 0 };
    entry.purchases += Number(row.purchases);
    entry.cents += Math.round(Number(row.amount) * 100);
    entry.realPurchases += Number(row.real_purchases || 0);
    totals.set(key, entry);
  }
  const years = [...totals.values()].map((entry) => ({
    year: entry.year,
    purchases: entry.purchases,
    amount: entry.cents / 100,
    realPurchases: entry.realPurchases,
    demoPurchases: entry.purchases - entry.realPurchases,
  }));
  if (!years.some((entry) => entry.year === year)) years.push({ year, purchases: 0, amount: 0, realPurchases: 0, demoPurchases: 0 });
  years.sort((a, b) => a.year - b.year);
  return {
    ...customer,
    years,
    loyalty: { year, ...loyaltyProgress(customer.stats.yearPurchases) },
    averageTicket: customer.stats.purchases ? money(customer.stats.amount / customer.stats.purchases) : null,
  };
}

/** Historial de compras del cliente (todas las fechas o un rango comercial), paginado. */
export async function customerPurchases(id, filters = {}, { queryExecutor = query } = {}) {
  const exists = await queryExecutor('SELECT 1 FROM cliente WHERE id_cliente = $1', [id]);
  if (!exists.rowCount) throw new AppError('Cliente no encontrado.', 404, 'CUSTOMER_NOT_FOUND');
  const limit = Math.min(Math.max(Number(filters.limit) || 25, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const params = [id];
  // Las ventas eliminadas desde el historial del administrador no aparecen en las compras del cliente.
  const where = ['v.id_cliente = $1', "v.estado IN ('PAGADA','ANULADA')", notDeletedSaleSql('v')];
  let from = filters.from;
  let to = filters.to;
  if (filters.year) {
    const year = Number(filters.year);
    if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new AppError('Año no válido.', 422, 'INVALID_CUSTOMER_FILTER');
    from = `${year}-01-01`;
    to = `${year}-12-31`;
  }
  for (const value of [from, to]) {
    if (value && !isBusinessDate(value)) throw new AppError('Las fechas deben tener formato AAAA-MM-DD.', 422, 'INVALID_DATE_FILTER');
  }
  if (from && to && from > to) throw new AppError('La fecha inicial no puede ser posterior a la final.', 422, 'INVALID_DATE_FILTER');
  const { start, end } = businessRangeUtc({ from, to });
  if (start) { params.push(start); where.push(`v.fecha_hora >= $${params.length}::timestamp`); }
  if (end) { params.push(end); where.push(`v.fecha_hora < $${params.length}::timestamp`); }
  const [rows, totals] = await Promise.all([
    queryExecutor(`SELECT v.id_venta AS id, v.fecha_hora, v.total, v.estado, (v.id_lote_demo IS NOT NULL) AS demo, ca.codigo AS caja
      FROM venta v JOIN caja ca ON ca.id_caja = v.id_caja
      WHERE ${where.join(' AND ')} ORDER BY v.fecha_hora DESC, v.id_venta DESC LIMIT ${limit} OFFSET ${offset}`, params),
    queryExecutor(`SELECT COUNT(*)::int AS total, SUM(CASE WHEN v.estado = 'PAGADA' THEN 1 ELSE 0 END)::int AS paid,
        COALESCE(SUM(CASE WHEN v.estado = 'PAGADA' THEN v.total ELSE 0 END), 0) AS amount
      FROM venta v WHERE ${where.join(' AND ')}`, params),
  ]);
  const summary = await saleSummaries(rows.rows.map((row) => Number(row.id)), queryExecutor);
  return {
    total: Number(totals.rows[0].total),
    paid: Number(totals.rows[0].paid || 0),
    amount: money(totals.rows[0].amount),
    limit,
    offset,
    rows: rows.rows.map((row) => mapSaleRow(row, summary)),
  };
}

function validateInput(input, { partial }) {
  const values = {};
  const fields = {
    name: ['nombre', (v) => text(v)], surname: ['apellido', (v) => text(v)], dni: ['dni', (v) => text(v)], ruc: ['ruc', (v) => text(v)],
    phone: ['telefono', (v) => text(v)], email: ['correo', (v) => text(v)], address: ['direccion', (v) => text(v)],
    birthDate: ['fecha_nacimiento', (v) => text(v)], status: ['estado', (v) => text(v)],
  };
  for (const [key, [column, normalize]] of Object.entries(fields)) {
    if (input[key] !== undefined) values[column] = normalize(input[key]);
  }
  if (!partial && !values.nombre) throw new AppError('El nombre es obligatorio.', 422, 'VALIDATION_ERROR');
  if ('nombre' in values && (!values.nombre || values.nombre.length < 2)) throw new AppError('El nombre debe tener al menos 2 caracteres.', 422, 'VALIDATION_ERROR');
  if (values.dni && !/^\d{8}$/.test(values.dni)) throw new AppError('El DNI debe tener 8 dígitos.', 422, 'VALIDATION_ERROR');
  if (values.ruc && !/^\d{11}$/.test(values.ruc)) throw new AppError('El RUC debe tener 11 dígitos.', 422, 'VALIDATION_ERROR');
  if (values.fecha_nacimiento) {
    if (!isBusinessDate(values.fecha_nacimiento) || values.fecha_nacimiento > businessDate() || values.fecha_nacimiento < '1900-01-01') {
      throw new AppError('La fecha de nacimiento no es válida.', 422, 'VALIDATION_ERROR');
    }
  }
  if (values.estado && !STATUSES.includes(values.estado)) throw new AppError('Estado no válido.', 422, 'VALIDATION_ERROR');
  return values;
}

function duplicateError(error) {
  if (error?.code === '23505') {
    const field = /ruc/i.test(error.constraint || error.detail || '') ? 'RUC' : 'DNI';
    return new AppError(`Ya existe un cliente con ese ${field}.`, 409, 'CUSTOMER_DUPLICATE');
  }
  return error;
}

/** Alta manual por personal autorizado (requiere consentimiento del cliente). */
export async function createCustomer(input, actor = {}) {
  if (input.consent !== true) throw new AppError('Registra el consentimiento del cliente para guardar sus datos.', 422, 'CONSENT_REQUIRED');
  const values = validateInput(input, { partial: false });
  try {
    return await transaction(async (db) => {
      const columns = Object.keys(values);
      const result = await db.query(`INSERT INTO cliente(${columns.join(',')}, tipo_cliente, consentimiento_datos_en)
        VALUES (${columns.map((_, index) => `$${index + 1}`).join(',')}, $${columns.length + 1}, NOW()) RETURNING id_cliente`,
      [...columns.map((column) => values[column]), values.ruc ? 'EMPRESA' : 'PERSONA']);
      const id = Number(result.rows[0].id_cliente);
      await insertAuditRecord(db, { userId: actor.userId, action: 'CLIENTE_CREADO', description: `Cliente ${id} registrado manualmente.`, ip: actor.ip });
      return id;
    }).then((id) => getCustomer(id));
  } catch (error) { throw duplicateError(error); }
}

/** Edición explícita por personal autorizado; nunca toca clientes DEMO. */
export async function updateCustomer(id, input, actor = {}) {
  const values = validateInput(input, { partial: true });
  if (!Object.keys(values).length) throw new AppError('No hay cambios para guardar.', 422, 'VALIDATION_ERROR');
  try {
    await transaction(async (db) => {
      const current = await db.query('SELECT id_lote_demo FROM cliente WHERE id_cliente = $1 FOR UPDATE', [id]);
      if (!current.rowCount) throw new AppError('Cliente no encontrado.', 404, 'CUSTOMER_NOT_FOUND');
      if (current.rows[0].id_lote_demo !== null) throw new AppError('Los clientes DEMO son de solo lectura.', 409, 'DEMO_READ_ONLY');
      const columns = Object.keys(values);
      await db.query(`UPDATE cliente SET ${columns.map((column, index) => `${column} = $${index + 2}`).join(', ')} WHERE id_cliente = $1`,
        [id, ...columns.map((column) => values[column])]);
      await insertAuditRecord(db, { userId: actor.userId, action: 'CLIENTE_ACTUALIZADO', description: `Cliente ${id}: ${columns.join(', ')}.`, ip: actor.ip });
    });
  } catch (error) { throw duplicateError(error); }
  return getCustomer(id);
}
