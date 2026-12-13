import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCashChange,
  calculatePaidAndPending,
  calculateTaxBreakdown,
  formatReceiptCorrelative,
  getCashPaymentValidationError,
} from '../src/domain/sale-pricing.js';
import {
  calculateNextStock,
  classifyMovement,
  classifyStockAlert,
  InventoryRuleError,
} from '../src/domain/inventory-movement.js';
import { getSale } from '../src/services/sales.service.js';
import { createSaleCreationService } from '../src/services/sale-creation.service.js';

function legacyTaxBreakdown(total) {
  return {
    total: Number(total),
    taxable: Number((Number(total) / 1.18).toFixed(2)),
    tax: Number((Number(total) - Number(total) / 1.18).toFixed(2)),
  };
}

function legacyStockNext({ currentStock, type, adjustment, quantity }) {
  const current = Number(currentStock);
  const qty = Number(quantity);
  const delta = type === 'INGRESO' || adjustment !== 'NEGATIVO' ? qty : -qty;
  const next = current + delta;
  if (next < 0) throw new Error('El ajuste dejaría el stock en negativo.');
  return next;
}

test('S27 pricing conserva el desglose de IGV en casos de centavos y límites', () => {
  for (const total of [0, 0.01, 0.5, 2.5, 10, 24.9, 59.99, 100, 999.95]) {
    assert.deepEqual(calculateTaxBreakdown(total), legacyTaxBreakdown(total));
  }
  assert.throws(() => calculateTaxBreakdown(Number.NaN), TypeError);
  assert.throws(() => calculateTaxBreakdown(-0.01), TypeError);
});

test('S27 pagos suman en centavos, calculan saldo, pago completo y vuelto sin deriva binaria', () => {
  const payments = [
    { status: 'APROBADO', monto: 0.1 },
    { status: 'APROBADO', monto: 0.2 },
    { status: 'RECHAZADO', monto: 50 },
  ];
  assert.deepEqual(calculatePaidAndPending(payments, 0.5), { paid: 0.3, pending: 0.2 });
  assert.deepEqual(calculatePaidAndPending([{ status: 'APROBADO', monto: 1.25 }], 1.25), { paid: 1.25, pending: 0 });
  assert.equal(calculateCashChange('EFECTIVO', 10.1, 0.2), 9.9);
  assert.equal(calculateCashChange('TARJETA', 10.1, 0.2), 0);
  assert.equal(formatReceiptCorrelative(7), '00000007');
  assert.throws(() => calculatePaidAndPending([], Number.NaN), TypeError);
});

test('S27 validación de pago conserva códigos, mensajes y umbral observable', () => {
  assert.deepEqual(getCashPaymentValidationError({ method: 'EFECTIVO', amount: 20.01, pending: 20, receivedAmount: 25 }), {
    message: 'El monto aplicado supera el saldo pendiente.', status: 422, code: 'PAYMENT_EXCEEDS_BALANCE',
  });
  assert.deepEqual(getCashPaymentValidationError({ method: 'EFECTIVO', amount: 20, pending: 20, receivedAmount: 19.99 }), {
    message: 'El monto recibido no cubre el pago.', status: 422, code: 'INSUFFICIENT_CASH',
  });
  assert.equal(getCashPaymentValidationError({ method: 'EFECTIVO', amount: 20, pending: 20, receivedAmount: 20 }), null);
  assert.equal(getCashPaymentValidationError({ method: 'TARJETA', amount: 20, pending: 20 }), null);
});

test('S27 inventario conserva el cálculo anterior y clasifica explícitamente el movimiento', () => {
  const cases = [
    { currentStock: 0, type: 'INGRESO', adjustment: 'POSITIVO', quantity: 1 },
    { currentStock: 5, type: 'INGRESO', adjustment: 'POSITIVO', quantity: 3 },
    { currentStock: 5, type: 'SALIDA_VENTA', adjustment: 'NEGATIVO', quantity: 2 },
    { currentStock: 5, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 5 },
    { currentStock: 5, type: 'AJUSTE', adjustment: 'POSITIVO', quantity: 2 },
    { currentStock: 5, type: 'AJUSTE', quantity: 2 },
  ];
  for (const input of cases) assert.equal(calculateNextStock(input), legacyStockNext(input));
  assert.deepEqual(classifyMovement({ type: 'SALIDA_VENTA' }), { type: 'SALIDA_VENTA', direction: -1 });
  assert.equal(classifyStockAlert(0, 5), 'AGOTADO');
  assert.equal(classifyStockAlert(5, 5), 'STOCK_MINIMO');
  assert.equal(classifyStockAlert(6, 5), null);
  assert.throws(() => calculateNextStock({ currentStock: 1, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 2 }),
    (error) => error instanceof InventoryRuleError && error.code === 'INSUFFICIENT_STOCK'
      && error.message === 'El ajuste dejaría el stock en negativo.');
  assert.throws(() => calculateNextStock({ currentStock: 3, type: 'AJUSTE', quantity: 0 }), TypeError);
  assert.throws(() => calculateNextStock({ currentStock: 3, type: 'DESCONOCIDO', quantity: 1 }), TypeError);
  assert.throws(() => classifyStockAlert(-1, 5), TypeError);
});

test('S27 getSale usa los helpers y mantiene DTO de venta, pagos, comprobante y redondeo', async () => {
  const responses = [
    { rowCount: 1, rows: [{ id_venta: 7, estado: 'EN_PROCESO', total: '0.30', id_caja: 2, caja: 'C-2', cajero: 'Cajero Prueba' }] },
    { rowCount: 1, rows: [{ id: 1, quantity: 1, price: '0.30' }] },
    { rowCount: 2, rows: [{ status: 'APROBADO', monto: '0.10' }, { status: 'APROBADO', monto: '0.20' }] },
    { rowCount: 1, rows: [{ id: 9, type: 'BOLETA', serie: 'B001', numero: '00000001', status: 'GENERADO' }] },
  ];
  let call = 0;
  const db = { async query() { return responses[call++]; } };
  const sale = await getSale(7, 12, db);
  assert.equal(call, 4);
  assert.deepEqual({ total: sale.total, taxable: sale.taxable, tax: sale.tax, paid: sale.paid, pending: sale.pending }, {
    total: 0.3, taxable: 0.25, tax: 0.05, paid: 0.3, pending: 0,
  });
  assert.deepEqual(sale.receipt, responses[3].rows[0]);
  assert.deepEqual(sale.items, responses[1].rows);
  assert.deepEqual(sale.payments, responses[2].rows);
});

test('S27 creación de ventas permite sustituir el puerto de persistencia mediante fake', async () => {
  const calls = [];
  const service = createSaleCreationService({
    saleRepository: { async createOrReuse(input, actor) { calls.push({ input, actor }); return { saleId: 41, replayed: true }; } },
    async getSale(id, userId) { return { id, userId, status: 'EN_PROCESO' }; },
  });
  const actor = { userId: 8, ip: '127.0.0.1' };
  const result = await service.create({ cashRegisterId: '3' }, actor, '00000000-0000-4000-8000-000000000001');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].input, {
    userId: 8,
    cashRegisterId: 3,
    idempotencyKey: '00000000-0000-4000-8000-000000000001',
    fingerprint: calls[0].input.fingerprint,
  });
  assert.match(calls[0].input.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(calls[0].actor, actor);
  assert.deepEqual(result, { sale: { id: 41, userId: 8, status: 'EN_PROCESO' }, replayed: true });
});
