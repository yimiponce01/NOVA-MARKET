import { AppError } from '../utils/AppError.js';

const DEFAULT_IGV_DIVISOR = 1.18;
const MONETARY_EPSILON = 0.001;
const RECEIPT_CORRELATIVE_WIDTH = 8;

export function calculateTaxBreakdown(total) {
  const numericTotal = Number(total);
  const taxable = Number((numericTotal / DEFAULT_IGV_DIVISOR).toFixed(2));
  const tax = Number((numericTotal - numericTotal / DEFAULT_IGV_DIVISOR).toFixed(2));
  return { total: numericTotal, taxable, tax };
}

export function calculatePaidAndPending(payments, total) {
  const paid = payments
    .filter((payment) => payment.status === 'APROBADO')
    .reduce((sum, payment) => sum + Number(payment.monto), 0);
  const pending = Number(Math.max(0, Number(total) - paid).toFixed(2));
  return { paid, pending };
}

export function validateCashPayment({ method, amount, pending, receivedAmount }) {
  if (Number(amount) > Number(pending) + MONETARY_EPSILON) {
    throw new AppError('El monto aplicado supera el saldo pendiente.', 422, 'PAYMENT_EXCEEDS_BALANCE');
  }
  if (method === 'EFECTIVO' && Number(receivedAmount) < Number(amount)) {
    throw new AppError('El monto recibido no cubre el pago.', 422, 'INSUFFICIENT_CASH');
  }
}

export function calculateCashChange(method, receivedAmount, amount) {
  if (method !== 'EFECTIVO') return 0;
  return Number((Number(receivedAmount) - Number(amount)).toFixed(2));
}

export function formatReceiptCorrelative(correlativeNumber) {
  return String(correlativeNumber).padStart(RECEIPT_CORRELATIVE_WIDTH, '0');
}
