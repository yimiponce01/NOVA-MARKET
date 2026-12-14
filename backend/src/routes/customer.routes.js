import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middlewares/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { validate } from '../validators/validate.js';
import { birthdayService } from '../services/birthday.service.js';
import { lookupScrall, ScrallError } from '../services/scrall.service.js';

const router = Router();
router.use(authenticate, authorize('CAJERO'));
router.post('/identificar', validate(z.object({ dni: z.string().regex(/^\d{8}$/), consent: z.boolean().optional().default(false) })), asyncHandler(async (req, res) => {
  try {
    const result = await birthdayService.identify({ ...req.body, lookup: (dni) => lookupScrall(dni) });
    return ok(res, result, result.message || 'Cliente identificado.');
  } catch (error) {
    if (!(error instanceof ScrallError)) throw error;
    // Fallo recuperable: la venta continúa. Misma forma de respuesta que el resto.
    return ok(res, { status: error.code, message: error.message, birthday: false, celebrated: false }, error.message);
  }
}));

export default router;
