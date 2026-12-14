export class InventoryRuleError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'InventoryRuleError';
    this.code = code;
  }
}

/** Classifies supported movements. AJUSTE without a sign retains the current positive default. */
export function classifyMovement({ type, adjustment }) {
  if (type === 'INGRESO') return { type, direction: 1 };
  if (type === 'SALIDA_VENTA') return { type, direction: -1 };
  if (type === 'AJUSTE') return { type, direction: adjustment === 'NEGATIVO' ? -1 : 1 };
  throw new TypeError('Tipo de movimiento no válido.');
}

/** Valor persistido en movimiento_inventario.direccion (migración 013). */
export function movementDirection({ type, adjustment }) {
  return classifyMovement({ type, adjustment }).direction > 0 ? 'ENTRADA' : 'SALIDA';
}

/** Preconditions: current stock is finite/non-negative; quantity is a positive integer. */
export function calculateNextStock({ currentStock, type, adjustment, quantity }) {
  const current = Number(currentStock);
  const qty = Number(quantity);
  if (!Number.isFinite(current) || current < 0) throw new TypeError('El stock actual debe ser finito y no negativo.');
  if (!Number.isSafeInteger(qty) || qty <= 0) throw new TypeError('La cantidad debe ser un entero positivo.');
  const movement = classifyMovement({ type, adjustment });
  const next = current + movement.direction * qty;
  if (next < 0) throw new InventoryRuleError('El ajuste dejaría el stock en negativo.', 'INSUFFICIENT_STOCK');
  return next;
}

export function classifyStockAlert(stock, minimum) {
  const numericStock = Number(stock);
  const numericMinimum = Number(minimum);
  if (!Number.isFinite(numericStock) || numericStock < 0
    || !Number.isFinite(numericMinimum) || numericMinimum < 0) {
    throw new TypeError('El stock y el mínimo deben ser finitos y no negativos.');
  }
  if (numericStock > numericMinimum) return null;
  return numericStock === 0 ? 'AGOTADO' : 'STOCK_MINIMO';
}
