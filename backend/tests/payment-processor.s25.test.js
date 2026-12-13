import test from 'node:test';
import assert from 'node:assert/strict';
import { IPaymentProcessor } from '../src/interfaces/IPaymentProcessor.js';
import { createPaymentProcessor } from '../src/services/payments/payment-processor.factory.js';

test('el puerto del contrato de pagos obliga a implementar process', async () => {
  await assert.rejects(new IPaymentProcessor().process({}), /must be implemented/);
});

test('el procesador local acepta efectivo sin simular un proveedor externo', async () => {
  const processor = createPaymentProcessor('local-cash');
  assert.deepEqual(await processor.process({ method: 'EFECTIVO', reference: 'cash-local' }), {
    approved: true, reference: 'cash-local',
  });
});

test('métodos externos y drivers desconocidos se rechazan de forma controlada', async () => {
  const processor = createPaymentProcessor();
  await assert.rejects(processor.process({ method: 'YAPE' }), (error) => error.status === 503 && error.code === 'INTEGRATION_NOT_CONFIGURED');
  await assert.rejects(createPaymentProcessor('disabled').process({ method: 'EFECTIVO' }), (error) => error.status === 503 && error.code === 'PAYMENT_PROCESSOR_DISABLED');
  assert.throws(() => createPaymentProcessor('gateway'), (error) => error.status === 503 && error.code === 'INTEGRATION_NOT_CONFIGURED');
});
