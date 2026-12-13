/**
 * Persistence port for idempotent sale creation.
 * `createOrReuse` atomically locks the cashier shift, applies the existing
 * active-draft policy, and stores the user-scoped request key and fingerprint.
 */
export class ISaleRepository {
  /** @param {{ userId: number, cashRegisterId: number, idempotencyKey: string, fingerprint: string }} input
   * @returns {Promise<{ saleId: number, replayed: boolean }>}
   * @throws {AppError} CASH_NOT_OPEN or IDEMPOTENCY_KEY_REUSED; database errors are rolled back.
   */
  async createOrReuse(_input, _actor) {
    throw new Error('ISaleRepository.createOrReuse must be implemented');
  }
}
