import { z } from 'zod';
import { getProductLimits } from '../config/product-limits.js';

const limits = getProductLimits();

const codeSchema = z.string().trim().min(limits.code.min).max(limits.code.max);
// Al crear, un código vacío u omitido significa "generar SKU automático" (NM-000001).
const blankToUndefined = (value) => (value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value);

const productFields = {
  categoryId: z.coerce.number().int().positive(),
  name: z.string().trim().min(limits.name.min).max(limits.name.max),
  description: z.string().max(limits.descriptionMax).optional().nullable(),
  price: z.coerce.number().positive(),
  minimumStock: z.coerce.number().int().nonnegative(),
  maximumStock: z.coerce.number().int().positive().optional().nullable(),
  initialStock: z.coerce.number().int().nonnegative().optional(),
  location: z.string().max(limits.locationMax).optional().nullable(),
};

export const productCreateSchema = z.object({
  ...productFields,
  code: z.preprocess(blankToUndefined, codeSchema.optional()),
});

/**
 * Omitted fields remain unchanged. Explicit null clears only the nullable
 * PostgreSQL fields inherited from the creation schema: description,
 * maximumStock and location. Required product fields stay non-nullable.
 * El código no se autogenera al editar: si se envía, debe ser válido.
 */
export const productUpdateSchema = z.object(productFields).partial().extend({
  code: codeSchema.optional(),
  active: z.boolean().optional(),
});
