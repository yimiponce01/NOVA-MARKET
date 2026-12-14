export const DEFAULT_INITIAL_STOCK = 0;
export const INITIAL_PRODUCT_STATUS = 'ACTIVO';

export function getInitialStock(stock) {
  return stock ?? DEFAULT_INITIAL_STOCK;
}

export function getStockStatus(stock, minimumStock) {
  if (stock === 0) return 'AGOTADO';
  if (stock <= minimumStock) return 'STOCK_BAJO';
  return 'DISPONIBLE';
}

/** Prefijo y ancho de los SKU automáticos (NM-000001). Desde 1.000.000 se usan todas las cifras. */
export const SKU_PREFIX = 'NM-';
export const SKU_DIGITS = 6;
export const SKU_MAX_ATTEMPTS = 50;

export function formatSku(sequenceValue) {
  const value = Number(sequenceValue);
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('El correlativo del SKU debe ser un entero positivo.');
  return `${SKU_PREFIX}${String(value).padStart(SKU_DIGITS, '0')}`;
}
