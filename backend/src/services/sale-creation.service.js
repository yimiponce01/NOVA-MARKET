import { createHash } from 'node:crypto';
import { AppError } from '../utils/AppError.js';

export function createSaleCreationService({ saleRepository }) {
  if (!saleRepository) throw new Error('saleRepository es obligatorio.');

  return {
    async createSale(input, actor, idempotencyKey) {
      if (!idempotencyKey) throw new AppError('Se requiere la cabecera Idempotency-Key.', 400, 'IDEMPOTENCY_KEY_REQUIRED');
      const requestHash = createHash('sha256')
        .update(JSON.stringify({ cashRegisterId: input.cashRegisterId }))
        .digest('hex');
      const result = await saleRepository.createDraft(input, actor, idempotencyKey, requestHash);
      return {
        sale: await saleRepository.getSale(result.saleId, actor.userId),
        replayed: result.replayed,
      };
    },
  };
}
