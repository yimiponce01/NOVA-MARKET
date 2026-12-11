import { AppError } from '../utils/AppError.js';

export function calculateNextStock({ currentStock, type, adjustment, quantity }) {
  const current = Number(currentStock);
  const qty = Number(quantity);
  const delta = type === 'INGRESO' || adjustment !== 'NEGATIVO' ? qty : -qty;
  const next = current + delta;
  if (next < 0) {
    throw new AppError('El ajuste dejaría el stock en negativo.', 409, 'INSUFFICIENT_STOCK');
  }
  return next;
}

export function classifyStockAlert(stock, minimum) {
  const numericStock = Number(stock);
  const numericMinimum = Number(minimum);
  if (numericStock > numericMinimum) return null;
  return numericStock === 0 ? 'AGOTADO' : 'STOCK_MINIMO';
}
