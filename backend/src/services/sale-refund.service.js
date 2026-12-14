import { transaction } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { audit } from './audit.service.js';

/*
 * «Anular con devolución» (hallazgo 1 de las pruebas E2E D5).
 *
 * Una venta EN_PROCESO puede tener pagos APROBADO y aun así no poder confirmarse
 * (por ejemplo, otra venta se llevó las últimas unidades). Antes quedaba atascada:
 * /anular la rechazaba (SALE_HAS_PAYMENT) y el cierre de caja contaba ese efectivo
 * mientras el reporte de caja lo excluía.
 *
 * Esta operación, en una sola transacción y con la venta bloqueada (FOR UPDATE):
 *  - registra una fila en devolucion_pago por cada pago APROBADO aún no devuelto
 *    (monto, método, motivo, usuario, turno y fecha); UNIQUE(id_pago) impide duplicarla;
 *  - conserva el pago original sin modificarlo (el historial no se altera);
 *  - pasa la venta a ANULADA, con lo que el efectivo esperado del turno y el
 *    reporte de caja vuelven a coincidir (ambos excluyen ventas no pagadas/anuladas);
 *  - audita VENTA_ANULADA_CON_DEVOLUCION.
 *
 * Solo hay procesador local de EFECTIVO (PAYMENT_DRIVER=local-cash): la devolución es
 * la entrega física del efectivo por el cajero. Otros métodos no tienen integración de
 * reembolso y se rechazan con REFUND_METHOD_UNSUPPORTED en lugar de simular uno.
 *
 * Permisos: el cajero dueño de la venta con su turno abierto, o un ADMINISTRADOR.
 */
export const REFUNDABLE_METHODS = Object.freeze(['EFECTIVO']);

export async function refundSale(saleId, { reason }, actor) {
  return transaction(async (db) => {
    const locked = await db.query(`SELECT id_venta,id_usuario,id_caja,estado,fecha_hora,total
      FROM venta WHERE id_venta=$1 FOR UPDATE`, [saleId]);
    const sale = locked.rows[0];
    const isAdmin = actor.role === 'ADMINISTRADOR';
    if (!sale || (!isAdmin && sale.id_usuario !== actor.userId)) {
      throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');
    }

    const previous = await db.query('SELECT COUNT(*) AS total FROM devolucion_pago WHERE id_venta=$1', [saleId]);
    if (sale.estado === 'ANULADA' && Number(previous.rows[0].total) > 0) {
      throw new AppError('La venta ya fue anulada con devolución.', 409, 'SALE_ALREADY_REFUNDED');
    }
    if (sale.estado !== 'EN_PROCESO') {
      throw new AppError('Solo se puede devolver el pago de una venta que no llegó a confirmarse.', 409, 'SALE_NOT_REFUNDABLE');
    }

    const payments = await db.query(`SELECT p.id_pago,p.monto,p.metodo_pago FROM pago p
      LEFT JOIN devolucion_pago d ON d.id_pago=p.id_pago
      WHERE p.id_venta=$1 AND p.estado='APROBADO' AND d.id_devolucion IS NULL
      ORDER BY p.id_pago`, [saleId]);
    if (!payments.rowCount) {
      throw new AppError('La venta no tiene pagos aprobados que devolver; anúlala normalmente.', 409, 'SALE_HAS_NO_PAYMENT');
    }
    const unsupported = payments.rows.find((payment) => !REFUNDABLE_METHODS.includes(payment.metodo_pago));
    if (unsupported) {
      throw new AppError(`No hay integración para devolver pagos ${unsupported.metodo_pago}; solo EFECTIVO.`, 409, 'REFUND_METHOD_UNSUPPORTED');
    }

    // Turno del cajero que cobró la venta (mismo criterio que el resumen de caja).
    const shift = await db.query(`SELECT id_cierre,estado FROM cierre_caja
      WHERE id_caja=$1 AND id_usuario=$2 AND fecha_apertura <= $3
        AND (fecha_cierre IS NULL OR fecha_cierre >= $3)
      ORDER BY fecha_apertura DESC LIMIT 1 FOR UPDATE`, [sale.id_caja, sale.id_usuario, sale.fecha_hora]);
    const shiftRow = shift.rows[0] ?? null;
    if (!isAdmin && shiftRow?.estado !== 'ABIERTA') {
      throw new AppError('Debes tener abierto el turno de caja de la venta para devolver el efectivo.', 409, 'CASH_NOT_OPEN');
    }

    const refunds = [];
    for (const payment of payments.rows) {
      const inserted = await db.query(`INSERT INTO devolucion_pago(id_venta,id_pago,id_usuario,id_cierre,monto,metodo_pago,motivo)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        RETURNING id_devolucion AS id,id_pago AS "paymentId",monto AS amount,metodo_pago AS method,fecha AS date`,
      [saleId, payment.id_pago, actor.userId, shiftRow?.id_cierre ?? null, payment.monto, payment.metodo_pago, reason]);
      refunds.push({ ...inserted.rows[0], amount: Number(inserted.rows[0].amount) });
    }
    const refundedAmount = Math.round(refunds.reduce((sum, refund) => sum + refund.amount * 100, 0)) / 100;

    await db.query(`UPDATE venta SET estado='ANULADA' WHERE id_venta=$1`, [saleId]);
    await audit(db, {
      ...actor,
      action: 'VENTA_ANULADA_CON_DEVOLUCION',
      description: `Venta ${saleId} anulada con devolución de S/ ${refundedAmount.toFixed(2)} `
        + `(pagos ${refunds.map((refund) => refund.paymentId).join(', ')}; turno ${shiftRow?.id_cierre ?? 'sin turno'}): ${reason}`,
    });
    return { id: Number(saleId), status: 'ANULADA', refundedAmount, shiftId: shiftRow?.id_cierre ?? null, refunds };
  });
}
