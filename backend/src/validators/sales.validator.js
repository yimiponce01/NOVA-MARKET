import { z } from 'zod';
import { AppError } from '../utils/AppError.js';

const idempotencyKeySchema = z.string().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);

export function validateIdempotencyKey(req, _res, next) {
  const header = req.get('Idempotency-Key');
  if (!header) return next(new AppError('Se requiere la cabecera Idempotency-Key.', 400, 'IDEMPOTENCY_KEY_REQUIRED'));

  const result = idempotencyKeySchema.safeParse(header);
  if (!result.success) {
    return next(new AppError('La cabecera Idempotency-Key no es válida.', 422, 'IDEMPOTENCY_KEY_INVALID'));
  }
  req.idempotencyKey = result.data;
  next();
}
