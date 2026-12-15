import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middlewares/auth.js';
import { automatedIdentificationLimiter } from '../middlewares/identificationLimits.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { validate } from '../validators/validate.js';
import { birthdayService } from '../services/birthday.service.js';
import { lookupScrall, ScrallError } from '../services/scrall.service.js';
import { customerLoyalty } from '../services/loyalty.service.js';
import * as customers from '../services/customer.service.js';

const router = Router();
router.use(authenticate);
const staff = authorize('CAJERO', 'ADMINISTRADOR');
const idParams = validate(z.object({ id: z.coerce.number().int().positive() }), 'params');
const optionalText = (max) => z.string().trim().max(max).optional().nullable();
const customerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  surname: optionalText(60),
  dni: z.string().regex(/^\d{8}$/).optional().nullable().or(z.literal('')),
  ruc: z.string().regex(/^\d{11}$/).optional().nullable().or(z.literal('')),
  phone: optionalText(15),
  email: z.string().trim().email().max(100).optional().nullable().or(z.literal('')),
  address: optionalText(150),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')),
  status: z.enum(['ACTIVO', 'INACTIVO']).optional(),
  consent: z.boolean().optional(),
});

// Gestión de clientes (cajeros y administradores).
router.get('/', staff, asyncHandler(async (req, res) => ok(res, await customers.listCustomers(req.query), 'Clientes consultados.')));
router.post('/', staff, validate(customerSchema), asyncHandler(async (req, res) =>
  ok(res, await customers.createCustomer(req.body, { userId: req.user.sub, ip: req.ip }), 'Cliente registrado.', 201)));
router.get('/:id', staff, idParams, asyncHandler(async (req, res) => ok(res, await customers.getCustomer(req.params.id), 'Cliente consultado.')));
router.put('/:id', staff, idParams, validate(customerSchema.partial().omit({ consent: true })), asyncHandler(async (req, res) =>
  ok(res, await customers.updateCustomer(req.params.id, req.body, { userId: req.user.sub, ip: req.ip }), 'Cliente actualizado.')));
router.get('/:id/compras', staff, idParams, asyncHandler(async (req, res) =>
  ok(res, await customers.customerPurchases(req.params.id, req.query), 'Compras del cliente consultadas.')));

// Espera máxima por un turno de Scrall (2 consultas cada 10 s por clave); la venta no se bloquea.
const SCRALL_MAX_WAIT_MS = 20_000;

// Identificación en el POS y contador de fidelización (solo cajeros).
router.post('/identificar', authorize('CAJERO'), automatedIdentificationLimiter, validate(z.object({ dni: z.string().regex(/^\d{8}$/), consent: z.boolean().optional().default(false) })), asyncHandler(async (req, res) => {
  try {
    const result = await birthdayService.identify({ ...req.body, lookup: (dni) => lookupScrall(dni, { maxWaitMs: SCRALL_MAX_WAIT_MS }) });
    return ok(res, result, result.message || 'Cliente identificado.');
  } catch (error) {
    if (!(error instanceof ScrallError)) throw error;
    // Fallo recuperable: la venta continúa. Misma forma de respuesta que el resto.
    return ok(res, { status: error.code, message: error.message, birthday: false, celebrated: false }, error.message);
  }
}));

// Contador anual de fidelización (solo lectura; sin felicitaciones ni recompensas).
router.get('/:id/fidelizacion', authorize('CAJERO'), validate(z.object({ id: z.coerce.number().int().positive() }), 'params'), asyncHandler(async (req, res) =>
  ok(res, await customerLoyalty(req.params.id), 'Contador de fidelización consultado.')));

export default router;
