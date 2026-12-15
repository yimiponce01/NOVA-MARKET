import { query, transaction } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { businessDate, businessRangeUtc } from '../utils/business-time.js';

/**
 * Contador anual de fidelización (preparado; sin felicitaciones ni recompensas).
 *
 * Cuenta las ventas PAGADAS asociadas al cliente dentro del año comercial de
 * Lima (1 de enero 00:00 a 31 de diciembre 24:00, hora de Lima). Las ventas
 * DEMO cuentan para clientes DEMO; el desglose real/DEMO se informa aparte.
 * Los ajustes DEMO (ajuste_compras_demo, 016) también suman al contador y a los
 * hitos, siempre desglosados (demoAdjustment). No son ventas: los reportes no los usan.
 * Usa el índice parcial idx_venta_cliente_pagada (migración 011).
 */
export const LOYALTY_GOAL = 500;

export function loyaltyYear(now = new Date()) {
  return Number(businessDate(now).slice(0, 4));
}

function yearRange(year) {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) {
    throw new AppError('Año de fidelización no válido.', 422, 'INVALID_LOYALTY_YEAR');
  }
  return businessRangeUtc({ from: `${year}-01-01`, to: `${year}-12-31` });
}

/**
 * Única fórmula del contador de fidelidad: compras registradas + ajuste DEMO.
 * La usan el listado, la ficha, el punto de venta y los hitos. Nunca los reportes
 * ni los importes, que solo cuentan ventas.
 */
export function loyaltyTotal(registered, demoAdjustment) {
  const registeredPurchases = Number(registered || 0);
  const demo = Number(demoAdjustment || 0);
  return { purchases: registeredPurchases + demo, registeredPurchases, demoAdjustment: demo };
}

export function loyaltyProgress(purchases, goal = LOYALTY_GOAL) {
  return {
    purchases,
    goal,
    remaining: Math.max(0, goal - purchases),
    reached: purchases >= goal,
    progress: Math.min(100, Math.round((purchases / goal) * 1000) / 10),
  };
}

const maskDni = (dni) => (dni ? `****${String(dni).trim().slice(-4)}` : null);
const fullName = (row) => [row.nombre, row.apellido].filter(Boolean).join(' ');

/** Contador de un cliente para el año comercial actual (o el indicado). */
export async function customerLoyalty(customerId, { year = loyaltyYear(), queryExecutor = query } = {}) {
  const { start, end } = yearRange(year);
  const customer = await queryExecutor(`SELECT id_cliente AS id, nombre, apellido, (id_lote_demo IS NOT NULL) AS demo
    FROM cliente WHERE id_cliente = $1`, [customerId]);
  if (!customer.rowCount) throw new AppError('Cliente no encontrado.', 404, 'CUSTOMER_NOT_FOUND');
  const counts = await queryExecutor(`SELECT COUNT(*)::int AS purchases,
      COALESCE(SUM(CASE WHEN id_lote_demo IS NULL THEN 1 ELSE 0 END), 0)::int AS "realPurchases"
    FROM venta WHERE id_cliente = $1 AND estado = 'PAGADA' AND fecha_hora >= $2::timestamp AND fecha_hora < $3::timestamp`,
  [customerId, start, end]);
  const { purchases, realPurchases } = counts.rows[0];
  const adjustment = await queryExecutor('SELECT cantidad FROM ajuste_compras_demo WHERE id_cliente = $1 AND anio = $2', [customerId, year]);
  const total = loyaltyTotal(purchases, adjustment.rows[0]?.cantidad);
  return {
    customerId: Number(customer.rows[0].id),
    name: fullName(customer.rows[0]),
    demoCustomer: customer.rows[0].demo === true,
    year,
    ...loyaltyProgress(total.purchases),
    realPurchases: Number(realPurchases),
    demoPurchases: Number(purchases) - Number(realPurchases),
    demoAdjustment: total.demoAdjustment,
  };
}

/** Clientes con más compras pagadas del año. dataset filtra por la marca del cliente. */
export async function topLoyalCustomers({ year = loyaltyYear(), dataset = 'real', limit = 10, queryExecutor = query } = {}) {
  const { start, end } = yearRange(year);
  const customerCondition = dataset === 'real' ? 'c.id_lote_demo IS NULL' : dataset === 'demo' ? 'c.id_lote_demo IS NOT NULL' : 'TRUE';
  const result = await queryExecutor(`SELECT c.id_cliente AS id, c.nombre, c.apellido, c.dni, (c.id_lote_demo IS NOT NULL) AS demo,
      COUNT(*)::int AS purchases, COALESCE(SUM(CASE WHEN v.id_lote_demo IS NULL THEN 1 ELSE 0 END), 0)::int AS "realPurchases",
      SUM(v.total) AS revenue
    FROM venta v JOIN cliente c ON c.id_cliente = v.id_cliente
    WHERE v.estado = 'PAGADA' AND v.fecha_hora >= $1::timestamp AND v.fecha_hora < $2::timestamp AND ${customerCondition}
    GROUP BY c.id_cliente, c.nombre, c.apellido, c.dni, c.id_lote_demo
    ORDER BY COUNT(*) DESC, c.id_cliente LIMIT $3`, [start, end, limit]);
  return result.rows.map((row) => ({
    customerId: Number(row.id),
    name: fullName(row),
    dni: maskDni(row.dni),
    demoCustomer: row.demo === true || row.demo === 't',
    year,
    ...loyaltyProgress(Number(row.purchases)),
    realPurchases: Number(row.realPurchases),
    demoPurchases: Number(row.purchases) - Number(row.realPurchases),
    revenue: Math.round(Number(row.revenue || 0) * 100) / 100,
  }));
}

// ---------------------------------------------------------------------------
// Hitos de fidelidad (celebración en el POS).
//
// Se cuentan TODAS las ventas PAGADAS asociadas al cliente, de cualquier año y
// procedencia, más sus ajustes DEMO (ficticios, ajuste_compras_demo). El contador
// nunca se guarda: se calcula en cada consulta. La
// tabla reconocimiento_fidelidad (migración 012) solo registra qué hito ya se
// celebró, para no repetirlo.
export const LOYALTY_MILESTONES = Object.freeze([
  Object.freeze({ threshold: 500, title: 'Cliente más fiel' }),
  Object.freeze({ threshold: 1000, title: 'Cliente legendario' }),
  Object.freeze({ threshold: 1500, title: 'Cliente de honor' }),
  Object.freeze({ threshold: 2000, title: 'Cliente extraordinario' }),
]);

/** Hito más alto alcanzado con esas compras, o null. */
export function milestoneFor(purchases, milestones = LOYALTY_MILESTONES) {
  let reached = null;
  for (const milestone of milestones) if (purchases >= milestone.threshold) reached = milestone;
  return reached ? { ...reached } : null;
}

/** Siguiente hito por alcanzar, con las compras que faltan, o null si ya alcanzó el último. */
export function nextMilestoneAfter(purchases, milestones = LOYALTY_MILESTONES) {
  const next = milestones.find((milestone) => purchases < milestone.threshold);
  return next ? { ...next, remaining: next.threshold - purchases } : null;
}

const UNDEFINED_TABLE = '42P01';

export class LoyaltyMilestoneService {
  constructor({ runTransaction = transaction } = {}) {
    this.runTransaction = runTransaction;
  }

  async countPurchases(db, customerId) {
    // Usa idx_venta_cliente_pagada (011): índice parcial por id_cliente de ventas pagadas.
    const result = await db.query(`SELECT count(*)::int AS purchases FROM public.venta
      WHERE id_cliente = $1 AND estado = 'PAGADA'`, [customerId]);
    return Number(result.rows[0]?.purchases || 0);
  }

  /** Unidades ficticias de demostración del cliente (0 si no tiene ajustes). */
  async countDemoAdjustment(db, customerId) {
    const result = await db.query(`SELECT COALESCE(SUM(cantidad), 0)::int AS adjustment FROM public.ajuste_compras_demo
      WHERE id_cliente = $1`, [customerId]);
    return Number(result.rows[0]?.adjustment || 0);
  }

  /**
   * Registra el hito si todavía no se celebró ese hito ni uno superior.
   * Devuelve true solo para la consulta que lo registró (UNIQUE + ON CONFLICT
   * resuelven consultas simultáneas).
   */
  async recordMilestone(db, customerId, threshold, purchases) {
    const result = await db.query(`
      INSERT INTO public.reconocimiento_fidelidad (id_cliente, hito, compras_al_reconocer)
      SELECT $1::int, $2::int, $3::int
      WHERE NOT EXISTS (
        SELECT 1 FROM public.reconocimiento_fidelidad WHERE id_cliente = $1::int AND hito >= $2::int
      )
      ON CONFLICT (id_cliente, hito) DO NOTHING
      RETURNING id_reconocimiento
    `, [customerId, threshold, purchases]);
    return result.rows.length === 1;
  }

  async highestRecognized(db, customerId) {
    const result = await db.query(`SELECT max(hito)::int AS hito FROM public.reconocimiento_fidelidad WHERE id_cliente = $1`, [customerId]);
    const value = result.rows[0]?.hito;
    return value == null ? null : Number(value);
  }

  /**
   * Evalúa la fidelidad de un cliente.
   * record=false (día de cumpleaños): no registra nada; el hito queda pendiente
   * para la siguiente consulta que no sea su cumpleaños.
   */
  async evaluate(customerId, { record = true } = {}) {
    const { purchases, registeredPurchases, demoAdjustment } = await this.runTransaction(async (db) => loyaltyTotal(
      await this.countPurchases(db, customerId), await this.countDemoAdjustment(db, customerId),
    ));
    const milestone = milestoneFor(purchases);
    const response = {
      purchases,
      milestone,
      nextMilestone: nextMilestoneAfter(purchases),
      celebrated: false,
      recognized: false,
      // Desglose solo si hay ajuste: la interfaz debe identificar las compras DEMO.
      ...(demoAdjustment ? { registeredPurchases, demoAdjustment } : {}),
    };
    if (!milestone) return response;
    try {
      await this.runTransaction(async (db) => {
        if (record) response.celebrated = await this.recordMilestone(db, customerId, milestone.threshold, purchases);
        const highest = response.celebrated ? milestone.threshold : await this.highestRecognized(db, customerId);
        response.recognized = highest != null && highest >= milestone.threshold;
      });
    } catch (error) {
      if (error?.code !== UNDEFINED_TABLE) throw error;
      // Migración 012 pendiente: se informa el hito, pero no se celebra sin poder registrarlo.
      response.celebrated = false;
      response.recognitionUnavailable = true;
    }
    return response;
  }
}

export const loyaltyMilestones = new LoyaltyMilestoneService();
