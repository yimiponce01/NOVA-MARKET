import { createHash } from 'node:crypto';
import { AppError } from '../utils/AppError.js';

export function createSaleCreationService({ saleRepository, getSale }) {
  if (!saleRepository || typeof saleRepository.createOrReuse !== 'function') {
    throw new TypeError('saleRepository.createOrReuse is required');
  }
  if (typeof getSale !== 'function') throw new TypeError('getSale is required');

  return {
    async create(input, actor, idempotencyKey) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(idempotencyKey || ''))) {
        throw new AppError('Se requiere una clave UUID válida en Idempotency-Key.', 400, 'IDEMPOTENCY_KEY_REQUIRED');
      }
      const normalized = { cashRegisterId: Number(input.cashRegisterId) };
      const fingerprint = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
      const result = await saleRepository.createOrReuse({
        userId: actor.userId,
        cashRegisterId: normalized.cashRegisterId,
        idempotencyKey,
        fingerprint,
      }, actor);
      return { sale: await getSale(result.saleId, actor.userId), replayed: result.replayed };
    },
  };
}
