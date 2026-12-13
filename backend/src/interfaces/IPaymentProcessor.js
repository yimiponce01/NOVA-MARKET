/**
 * Payment policy port for the current local tender flow.
 *
 * Implementations run inside the PostgreSQL payment transaction and therefore
 * must be deterministic and have no external side effects. No external gateway
 * implementation is enabled by this contract yet.
 */
export class IPaymentProcessor {
  async process(_payment) {
    throw new Error('IPaymentProcessor.process() must be implemented.');
  }
}
