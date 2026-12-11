import { IPaymentProcessor } from '../../interfaces/IPaymentProcessor.js';
import { AppError } from '../../utils/AppError.js';

export class DisabledPaymentProcessor extends IPaymentProcessor {
  constructor() {
    super('disabled');
  }

  async process({ method }) {
    if (method !== 'EFECTIVO') {
      throw new AppError('La integración financiera no está configurada.', 503, 'INTEGRATION_NOT_CONFIGURED');
    }
    return { approved: true, simulated: false };
  }
}

export class MockPaymentProcessor extends IPaymentProcessor {
  constructor() {
    super('mock');
  }

  async process({ method, reference }) {
    if (method === 'EFECTIVO') {
      return { approved: true, simulated: false };
    }
    return {
      approved: true,
      simulated: true,
      reference: reference || `MOCK-${method}`,
    };
  }
}

export class GatewayPaymentProcessor extends IPaymentProcessor {
  constructor({ gatewayUrl = '', hasToken = false } = {}) {
    super('gateway');
    this.gatewayUrl = gatewayUrl;
    this.hasToken = hasToken;
  }

  async process({ method }) {
    if (method === 'EFECTIVO') {
      return { approved: true, simulated: false };
    }
    throw new AppError('La pasarela financiera externa no tiene credenciales productivas activas.', 503, 'INTEGRATION_NOT_CONFIGURED');
  }
}

export function createPaymentProcessor(driver = 'disabled', options = {}) {
  switch (driver) {
    case 'disabled':
      return new DisabledPaymentProcessor();
    case 'mock':
      return new MockPaymentProcessor();
    case 'gateway':
      return new GatewayPaymentProcessor(options);
    default:
      throw new Error(`PAYMENT_DRIVER desconocido: ${driver}`);
  }
}
