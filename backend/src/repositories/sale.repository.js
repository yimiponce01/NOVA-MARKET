import { transaction } from '../config/database.js';
import { insertAuditRecord as audit } from './audit.repository.js';
import { ISaleRepository } from '../interfaces/ISaleRepository.js';
import { AppError } from '../utils/AppError.js';

export class SaleRepository extends ISaleRepository {
  async createOrReuse({ userId, cashRegisterId, idempotencyKey, fingerprint }, actor) {
    const resolveKey = async (db) => {
      const existing = await db.query(`SELECT huella, id_venta FROM public.venta_idempotencia
        WHERE id_usuario=$1 AND clave=$2`, [userId, idempotencyKey]);
      if (!existing.rowCount) return null;
      if (existing.rows[0].huella.trim() !== fingerprint) {
        throw new AppError('La clave de idempotencia ya se usó para otra solicitud.', 409, 'IDEMPOTENCY_KEY_REUSED');
      }
      return { saleId: existing.rows[0].id_venta, replayed: true };
    };

    try {
      return await transaction(async (db) => {
        const firstAttempt = await resolveKey(db);
        if (firstAttempt) return firstAttempt;

        // Serialize sale creation against closing this exact shift.
        const shift = await db.query(`SELECT id_cierre FROM public.cierre_caja
          WHERE id_caja=$1 AND id_usuario=$2 AND estado='ABIERTA' FOR UPDATE`, [cashRegisterId, userId]);
        if (!shift.rowCount) throw new AppError('Debes abrir la caja antes de registrar ventas.', 409, 'CASH_NOT_OPEN');

        // A concurrent request for this user/shift may have committed while this one waited.
        const afterShiftLock = await resolveKey(db);
        if (afterShiftLock) return afterShiftLock;

        const draft = await db.query(`SELECT id_venta FROM public.venta
          WHERE id_usuario=$1 AND id_caja=$2 AND estado='EN_PROCESO'
          ORDER BY id_venta DESC LIMIT 1 FOR UPDATE`, [userId, cashRegisterId]);
        let saleId;
        if (draft.rowCount) {
          saleId = draft.rows[0].id_venta;
        } else {
          const created = await db.query(`INSERT INTO public.venta(id_usuario,id_caja)
            VALUES ($1,$2) RETURNING id_venta`, [userId, cashRegisterId]);
          saleId = created.rows[0].id_venta;
          await audit(db, { ...actor, action: 'VENTA_INICIADA', description: `Venta ${saleId} iniciada` });
        }

        await db.query(`INSERT INTO public.venta_idempotencia(id_usuario,clave,huella,id_venta)
          VALUES ($1,$2,$3,$4)`, [userId, idempotencyKey, fingerprint, saleId]);
        return { saleId, replayed: false };
      });
    } catch (error) {
      if (error.code !== '23505' || error.constraint !== 'pk_venta_idempotencia') throw error;
      // A same-key request on another shift may race past the different shift row lock.
      const resolved = await transaction(resolveKey);
      if (resolved) return resolved;
      throw error;
    }
  }
}
