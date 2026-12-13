const DEFAULT_IGV_DIVISOR = 1.18;
const MONETARY_EPSILON = 0.001;
const RECEIPT_CORRELATIVE_WIDTH = 8;

function toCents(value, fieldName) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) throw new TypeError(`${fieldName} debe ser un importe finito.`);
  return Math.round(amount * 100);
}

/** Keeps the existing two-decimal IGV presentation rule for a tax-inclusive total. */
export function calculateTaxBreakdown(total) {
  const numericTotal = Number(total);
  if (!Number.isFinite(numericTotal) || numericTotal < 0) {
    throw new TypeError('El total debe ser un importe finito no negativo.');
  }
  const taxable = Number((numericTotal / DEFAULT_IGV_DIVISOR).toFixed(2));
  const tax = Number((numericTotal - numericTotal / DEFAULT_IGV_DIVISOR).toFixed(2));
  return { total: numericTotal, taxable, tax };
}

/** Sums approved payments in integer cents to avoid binary floating-point drift. */
export function calculatePaidAndPending(payments, total) {
  if (!Array.isArray(payments)) throw new TypeError('payments debe ser una lista.');
  const totalCents = toCents(total, 'total');
  const paidCents = payments
    .filter((payment) => payment.status === 'APROBADO')
    .reduce((sum, payment) => sum + toCents(payment.monto, 'monto'), 0);
  return { paid: paidCents / 100, pending: Math.max(0, totalCents - paidCents) / 100 };
}

/** Returns a public validation issue; translation to AppError stays in the service layer. */
export function getCashPaymentValidationError({ method, amount, pending, receivedAmount }) {
  const numericAmount = Number(amount);
  const numericPending = Number(pending);
  if (!Number.isFinite(numericAmount) || !Number.isFinite(numericPending)) {
    throw new TypeError('amount y pending deben ser importes finitos.');
  }
  if (numericAmount > numericPending + MONETARY_EPSILON) {
    return { message: 'El monto aplicado supera el saldo pendiente.', status: 422, code: 'PAYMENT_EXCEEDS_BALANCE' };
  }
  if (method === 'EFECTIVO' && (receivedAmount == null || Number(receivedAmount) < numericAmount)) {
    return { message: 'El monto recibido no cubre el pago.', status: 422, code: 'INSUFFICIENT_CASH' };
  }
  return null;
}

export function calculateCashChange(method, receivedAmount, amount) {
  if (method !== 'EFECTIVO') return 0;
  return (toCents(receivedAmount, 'receivedAmount') - toCents(amount, 'amount')) / 100;
}

export function formatReceiptCorrelative(correlativeNumber) {
  return String(correlativeNumber).padStart(RECEIPT_CORRELATIVE_WIDTH, '0');
}
