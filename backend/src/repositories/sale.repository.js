import { query, transaction } from '../config/database.js';
import { ISaleRepository } from '../interfaces/ISaleRepository.js';
import { AppError } from '../utils/AppError.js';
import { insertAuditRecord } from './audit.repository.js';

export async function getSale(id, userId, db = { query }) {
  const sale = await db.query(`SELECT v.*,c.codigo AS caja,CONCAT(u.nombre,' ',u.apellido) AS cajero
    FROM venta v JOIN caja c ON c.id_caja=v.id_caja JOIN usuario u ON u.id_usuario=v.id_usuario
    WHERE v.id_venta=$1 AND ($2::int IS NULL OR v.id_usuario=$2)`, [id, userId || null]);
  if (!sale.rowCount) throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');
  const details = await db.query(`SELECT d.id_detalle AS id,d.id_producto AS "productId",p.codigo_barra AS code,p.nombre,
    d.cantidad AS quantity,d.precio_unitario AS price,d.subtotal
    FROM detalle_venta d JOIN producto p ON p.id_producto=d.id_producto WHERE d.id_venta=$1 ORDER BY d.id_detalle`, [id]);
  const payments = await db.query(`SELECT id_pago AS id,metodo_pago AS method,monto,monto_recibido AS "receivedAmount",
    estado AS status,referencia AS reference FROM pago WHERE id_venta=$1 ORDER BY id_pago`, [id]);
  const total = Number(sale.rows[0].total);
  const paid = payments.rows.filter((payment) => payment.status === 'APROBADO').reduce((sum, payment) => sum + Number(payment.monto), 0);
  return {
    id: sale.rows[0].id_venta, status: sale.rows[0].estado, date: sale.rows[0].fecha_hora,
    cashRegisterId: sale.rows[0].id_caja, cashRegister: sale.rows[0].caja, cashier: sale.rows[0].cajero,
    total, taxable: Number((total / 1.18).toFixed(2)), tax: Number((total - total / 1.18).toFixed(2)),
    paid, pending: Number(Math.max(0, total - paid).toFixed(2)), items: details.rows, payments: payments.rows,
  };
}

export class SaleRepository extends ISaleRepository {
  async createDraft(command, actor, idempotencyKey, requestHash) {
    try {
      return await transaction(async (db) => {
        const existing = await db.query(`SELECT hash_solicitud,id_venta FROM venta_idempotencia
          WHERE id_usuario=$1 AND clave=$2 FOR UPDATE`, [actor.userId, idempotencyKey]);
        if (existing.rowCount) return this.resolveExisting(existing.rows[0], requestHash);

        const shift = await db.query(`SELECT 1 FROM cierre_caja
          WHERE id_caja=$1 AND id_usuario=$2 AND estado='ABIERTA'`, [command.cashRegisterId, actor.userId]);
        if (!shift.rowCount) throw new AppError('Debes abrir la caja antes de registrar ventas.', 409, 'CASH_NOT_OPEN');

        try {
          await db.query(`INSERT INTO venta_idempotencia(id_usuario,clave,hash_solicitud)
            VALUES ($1,$2,$3)`, [actor.userId, idempotencyKey, requestHash]);
        } catch (error) {
          if (error.code === '23505') {
            throw Object.assign(new Error('Conflicto concurrente de clave idempotente.'), {
              code: 'IDEMPOTENCY_CONFLICT',
              cause: error,
            });
          }
          throw error;
        }

        const result = await db.query(`INSERT INTO venta(id_usuario,id_caja)
          VALUES ($1,$2) RETURNING id_venta`, [actor.userId, command.cashRegisterId]);
        const saleId = result.rows[0].id_venta;
        await db.query(`UPDATE venta_idempotencia SET id_venta=$3
          WHERE id_usuario=$1 AND clave=$2`, [actor.userId, idempotencyKey, saleId]);
        await insertAuditRecord(db, {
          ...actor,
          action: 'VENTA_INICIADA',
          description: `Venta ${saleId} iniciada`,
        });
        return { saleId, replayed: false };
      });
    } catch (error) {
      if (error.code !== 'IDEMPOTENCY_CONFLICT') throw error;
      const existing = await query(`SELECT hash_solicitud,id_venta FROM venta_idempotencia
        WHERE id_usuario=$1 AND clave=$2`, [actor.userId, idempotencyKey]);
      if (!existing.rowCount) throw error.cause;
      return this.resolveExisting(existing.rows[0], requestHash);
    }
  }

  resolveExisting(existing, requestHash) {
    if (!existing.id_venta) throw new Error('La operación idempotente no tiene una venta confirmada.');
    if (existing.hash_solicitud !== requestHash) {
      throw new AppError('La clave de idempotencia ya se usó con otros datos.', 409, 'IDEMPOTENCY_KEY_REUSED');
    }
    return { saleId: existing.id_venta, replayed: true };
  }

  getSale(id, userId, db) {
    return getSale(id, userId, db);
  }
}
