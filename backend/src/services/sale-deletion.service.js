import { query, transaction } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { audit } from './audit.service.js';
import { syncStockAlert } from './stock-alert.service.js';
import { calculateNextStock } from '../domain/inventory-movement.js';

/**
 * «Eliminar venta» del historial del administrador (eliminación LÓGICA).
 *
 * No se borran filas: el comprobante tiene un correlativo ya consumido y su
 * clave foránea no tiene cascada a propósito; pagos y movimientos son el
 * rastro financiero y de inventario. La venta pasa a ANULADA, el stock vuelve
 * con un movimiento INGRESO compensatorio (referencia VENTA-n) y la operación
 * queda en auditoría. Pagos y comprobante se conservan.
 *
 * Una venta eliminada se reconoce sin columnas nuevas: ANULADA con un pago
 * APROBADO. La anulación normal (cancelSale) solo procede sin pagos aprobados,
 * así que ambas situaciones no se confunden.
 */
export const SALE_DELETION_WINDOW_SECONDS = 5 * 60;

// Subconsulta no correlacionada (pago.id_venta es NOT NULL, así que NOT IN es seguro).
const APPROVED_PAYMENT_SALES = "SELECT p_del.id_venta FROM pago p_del WHERE p_del.estado = 'APROBADO'";

/** Condición SQL: la venta fue eliminada desde el historial. */
export function deletedSaleSql(alias = 'v') {
  return `(${alias}.estado = 'ANULADA' AND ${alias}.id_venta IN (${APPROVED_PAYMENT_SALES}))`;
}
export function notDeletedSaleSql(alias = 'v') {
  return `(${alias}.estado <> 'ANULADA' OR ${alias}.id_venta NOT IN (${APPROVED_PAYMENT_SALES}))`;
}

/**
 * Plazo de eliminación. La confirmación es el instante del primer movimiento
 * SALIDA_VENTA de la venta (se inserta en la misma transacción que la
 * confirma). Se compara con now() de la propia base: mismo reloj que generó
 * el movimiento, sin depender del reloj del navegador ni del servidor web.
 */
export async function saleDeletionStatus(saleId, db = { query }) {
  const result = await db.query(
    'SELECT estado, now() AS db_now FROM venta WHERE id_venta = $1',
    [saleId]
  );

  if (!result.rowCount) return null;

  const confirmation = await db.query(
    `SELECT MIN(fecha) AT TIME ZONE 'UTC' AS confirmed_at
     FROM movimiento_inventario
     WHERE referencia = $1 AND tipo_movimiento = 'SALIDA_VENTA'`,
    [`VENTA-${saleId}`]
  );

  const row = {
    ...result.rows[0],
    confirmed_at: confirmation.rows[0]?.confirmed_at ?? null
  };

  const confirmedAt = row.confirmed_at instanceof Date
    ? row.confirmed_at
    : (row.confirmed_at ? new Date(row.confirmed_at) : null);

  const now = row.db_now instanceof Date
    ? row.db_now
    : new Date(row.db_now);

  if (row.estado !== 'PAGADA' || !confirmedAt || Number.isNaN(confirmedAt.getTime())) {
    return {
      allowed: false,
      status: row.estado,
      confirmedAt: null,
      deadline: null,
      secondsLeft: 0
    };
  }

  const deadline = new Date(
    confirmedAt.getTime() + SALE_DELETION_WINDOW_SECONDS * 1000
  );

  const secondsLeft = Math.max(
    0,
    Math.floor((deadline.getTime() - now.getTime()) / 1000)
  );

  return {
    allowed: secondsLeft > 0,
    status: row.estado,
    confirmedAt: confirmedAt.toISOString(),
    deadline: deadline.toISOString(),
    secondsLeft
  };
}
const moneyText = (value) => Number(value).toFixed(2);

/** Elimina (anula) una venta confirmada dentro de los 5 minutos. Solo administrador (lo exige la ruta). */
export async function deleteSale(saleId, actor) {
  return transaction(async (db) => {
    // El bloqueo serializa eliminaciones simultáneas: la segunda ve ANULADA y se rechaza.
    const locked = await db.query(`SELECT id_venta, estado, id_caja, id_usuario, total, fecha_hora, serie, numero
      FROM venta WHERE id_venta = $1 FOR UPDATE`, [saleId]);
    if (!locked.rowCount) throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');
    const sale = locked.rows[0];
    if (sale.estado === 'ANULADA') {
      const deleted = await db.query(`SELECT 1 FROM venta v WHERE v.id_venta = $1 AND ${deletedSaleSql('v')}`, [saleId]);
      if (deleted.rowCount) throw new AppError('La venta ya fue eliminada.', 409, 'SALE_ALREADY_DELETED');
    }
    if (sale.estado !== 'PAGADA') throw new AppError('Solo se puede eliminar una venta confirmada.', 409, 'SALE_NOT_DELETABLE');

    const status = await saleDeletionStatus(saleId, db);
    if (!status?.confirmedAt) throw new AppError('No se encontró la confirmación de la venta.', 409, 'SALE_NOT_DELETABLE');
    if (!status.allowed) {
      throw new AppError('El plazo de 5 minutos para eliminar la venta ya terminó.', 409, 'SALE_DELETION_EXPIRED');
    }

    // El turno de caja de la venta debe seguir abierto: un cierre ya guardado no se recalcula.
    const shift = await db.query(`SELECT id_cierre FROM cierre_caja
      WHERE id_caja = $1 AND id_usuario = $2 AND estado = 'ABIERTA' AND fecha_apertura <= $3::timestamp
      FOR UPDATE`, [sale.id_caja, sale.id_usuario, sale.fecha_hora]);
    if (!shift.rowCount) {
      throw new AppError('El turno de caja de esta venta ya se cerró; no se puede eliminar.', 409, 'CASH_SHIFT_CLOSED');
    }

    // Se repone exactamente lo que descontó la confirmación (movimientos SALIDA_VENTA de la venta).
    const reference = `VENTA-${saleId}`;
    const sold = await db.query(`SELECT m.id_producto, SUM(m.cantidad)::int AS cantidad
      FROM movimiento_inventario m WHERE m.referencia = $1 AND m.tipo_movimiento = 'SALIDA_VENTA'
      GROUP BY m.id_producto ORDER BY m.id_producto`, [reference]);
    const restored = [];
    for (const line of sold.rows) {
      const stock = await db.query('SELECT stock_actual FROM inventario WHERE id_producto = $1 FOR UPDATE', [line.id_producto]);
      if (!stock.rowCount) throw new AppError('No se encontró el inventario de un producto de la venta.', 409, 'INVENTORY_NOT_FOUND');
      const next = calculateNextStock({ currentStock: stock.rows[0].stock_actual, type: 'INGRESO', quantity: Number(line.cantidad) });
      await db.query('UPDATE inventario SET stock_actual = $2::int WHERE id_producto = $1', [line.id_producto, next]);
      await syncStockAlert(db, line.id_producto);
      await db.query(`INSERT INTO movimiento_inventario(id_producto,id_usuario,tipo_movimiento,cantidad,motivo,referencia,direccion,stock_resultante)
        VALUES ($1,$2,'INGRESO',$3,'Reposición por venta eliminada',$4,'ENTRADA',$5)`, [line.id_producto, actor.userId, line.cantidad, reference, next]);
      restored.push({ productId: Number(line.id_producto), quantity: Number(line.cantidad), stock: next });
    }

    await db.query(`UPDATE venta SET estado = 'ANULADA' WHERE id_venta = $1`, [saleId]);
    const receipt = sale.serie && sale.numero ? `; comprobante ${String(sale.serie).trim()}-${sale.numero} conservado` : '';
    await audit(db, {
      ...actor,
      action: 'VENTA_ELIMINADA',
      description: `Venta ${saleId} eliminada (S/ ${moneyText(sale.total)}); stock repuesto${receipt}`.slice(0, 255),
    });
    return { id: Number(saleId), status: 'ELIMINADA', restored };
  });
}
