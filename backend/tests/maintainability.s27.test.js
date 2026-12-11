import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCashChange,
  calculatePaidAndPending,
  calculateTaxBreakdown,
  formatReceiptCorrelative,
  validateCashPayment,
} from '../src/domain/sale-pricing.js';
import { calculateNextStock, classifyStockAlert } from '../src/domain/inventory-movement.js';

function legacyStockNext(current, type, adjustment, quantity) {
  let next;
  if (type === 'INGRESO') next = current + quantity;
  else {
    next = adjustment === 'NEGATIVO' ? current - quantity : current + quantity;
  }
  if (next < 0) throw new Error('El ajuste dejaría el stock en negativo.');
  return next;
}

test('TC-S27-01 paridad de desglose tributario e importes de venta', () => {
  for (const total of [0, 0.5, 10, 24.9, 59.99, 100, 999.95]) {
    const result = calculateTaxBreakdown(total);
    assert.equal(result.total, total);
    assert.equal(result.taxable, Number((total / 1.18).toFixed(2)));
    assert.equal(result.tax, Number((total - total / 1.18).toFixed(2)));
  }

  const summary = calculatePaidAndPending([
    { status: 'APROBADO', monto: 10 },
    { status: 'RECHAZADO', monto: 50 },
    { status: 'APROBADO', monto: 4.9 },
  ], 24.9);
  assert.deepEqual(summary, { paid: 14.9, pending: 10 });
  assert.equal(calculatePaidAndPending([{ status: 'APROBADO', monto: 30 }], 24.9).pending, 0);
});

test('TC-S27-02 validaciones y reglas de pago conservan comportamiento observable', () => {
  assert.throws(
    () => validateCashPayment({ method: 'EFECTIVO', amount: 30, pending: 20, receivedAmount: 30 }),
    (err) => err.code === 'PAYMENT_EXCEEDS_BALANCE' && err.status === 422,
  );
  assert.throws(
    () => validateCashPayment({ method: 'EFECTIVO', amount: 20, pending: 20, receivedAmount: 10 }),
    (err) => err.code === 'INSUFFICIENT_CASH' && err.status === 422,
  );

  assert.doesNotThrow(() => validateCashPayment({ method: 'EFECTIVO', amount: 20, pending: 20, receivedAmount: 20 }));
  assert.equal(calculateCashChange('EFECTIVO', 50, 20), 30);
  assert.equal(calculateCashChange('TARJETA', 50, 20), 0);
  assert.equal(formatReceiptCorrelative(7), '00000007');
});

test('TC-S27-03 paridad combinatoria de movimientos de inventario y clasificación de alertas', () => {
  const cases = [
    { current: 0, type: 'INGRESO', adjustment: 'POSITIVO', quantity: 1 },
    { current: 5, type: 'INGRESO', adjustment: 'POSITIVO', quantity: 3 },
    { current: 5, type: 'SALIDA_VENTA', adjustment: 'NEGATIVO', quantity: 2 },
    { current: 5, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 5 },
    { current: 5, type: 'AJUSTE', adjustment: 'POSITIVO', quantity: 2 },
    { current: 1, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 2 },
  ];

  for (const input of cases) {
    let expected;
    let expectedError = null;
    try {
      expected = legacyStockNext(input.current, input.type, input.adjustment, input.quantity);
    } catch (error) {
      expectedError = error;
    }

    if (expectedError) {
      assert.throws(
        () => calculateNextStock({ currentStock: input.current, type: input.type, adjustment: input.adjustment, quantity: input.quantity }),
        (err) => err.code === 'INSUFFICIENT_STOCK' && err.status === 409,
      );
    } else {
      assert.equal(
        calculateNextStock({ currentStock: input.current, type: input.type, adjustment: input.adjustment, quantity: input.quantity }),
        expected,
      );
    }
  }

  assert.equal(classifyStockAlert(0, 5), 'AGOTADO');
  assert.equal(classifyStockAlert(5, 5), 'STOCK_MINIMO');
  assert.equal(classifyStockAlert(6, 5), null);
});
