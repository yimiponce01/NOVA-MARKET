import { IPaymentProcessor } from '../../interfaces/IPaymentProcessor.js';
import { AppError } from '../../utils/AppError.js';

export class LocalCashPaymentProcessor extends IPaymentProcessor {
  async process(payment) {
    if (payment.method !== 'EFECTIVO') {
      throw new AppError('La integración financiera no está configurada.', 503, 'INTEGRATION_NOT_CONFIGURED');
    }
    return { approved: true, reference: payment.reference || null };
  }
}

export class DisabledPaymentProcessor extends IPaymentProcessor {
  async process() {
    throw new AppError('El procesamiento de pagos está deshabilitado.', 503, 'PAYMENT_PROCESSOR_DISABLED');
  }
}

export function createPaymentProcessor(driver = 'local-cash') {
  if (driver === 'local-cash') return new LocalCashPaymentProcessor();
  if (driver === 'disabled') return new DisabledPaymentProcessor();
  throw new AppError('El procesador solicitado no está implementado.', 503, 'INTEGRATION_NOT_CONFIGURED');
}
