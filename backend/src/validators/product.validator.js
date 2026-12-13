import { z } from 'zod';
import { getProductLimits } from '../config/product-limits.js';

const limits = getProductLimits();

export const productCreateSchema = z.object({
  categoryId: z.coerce.number().int().positive(),
  code: z.string().trim().min(limits.code.min).max(limits.code.max),
  name: z.string().trim().min(limits.name.min).max(limits.name.max),
  description: z.string().max(limits.descriptionMax).optional().nullable(),
  price: z.coerce.number().positive(),
  minimumStock: z.coerce.number().int().nonnegative(),
  maximumStock: z.coerce.number().int().positive().optional().nullable(),
  initialStock: z.coerce.number().int().nonnegative().optional(),
  location: z.string().max(limits.locationMax).optional().nullable(),
});

/**
 * Omitted fields remain unchanged. Explicit null clears only the nullable
 * PostgreSQL fields inherited from the creation schema: description,
 * maximumStock and location. Required product fields stay non-nullable.
 */
export const productUpdateSchema = productCreateSchema.partial().extend({
  active: z.boolean().optional(),
});
