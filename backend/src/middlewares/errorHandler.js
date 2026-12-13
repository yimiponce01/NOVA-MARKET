import { AppError } from '../utils/AppError.js';

export function errorHandler(error, _req, res, _next) {
  const status = error.status || 500;
  if (status === 500) console.error(error);
  const safeApplicationError = error instanceof AppError;
  res.status(status).json({
    success: false,
    data: null,
    message: status === 500 && !safeApplicationError ? 'Error interno del servidor.' : error.message,
    code: status === 500 && !safeApplicationError ? 'INTERNAL_ERROR' : error.code || 'INTERNAL_ERROR',
    ...(status !== 500 && error.details ? { details: error.details } : {}),
  });
}
