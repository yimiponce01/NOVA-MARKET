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
