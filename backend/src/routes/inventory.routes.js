import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middlewares/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { validate } from '../validators/validate.js';
import * as service from '../services/inventory.service.js';

const router = Router();
// Almacén e inventario: solo ADMINISTRADOR (el sistema tiene dos roles, ADMINISTRADOR y CAJERO).
const warehouseRoles = ['ADMINISTRADOR'];
const inventoryReaders = warehouseRoles;
const movementSchema = z.object({
  productId: z.coerce.number().int().positive(),
  type: z.enum(['INGRESO', 'AJUSTE']),
  adjustment: z.enum(['POSITIVO', 'NEGATIVO']).optional(),
  quantity: z.coerce.number().int().positive(),
  reason: z.string().trim().min(3).max(150),
  reference: z.string().max(50).optional().nullable(),
});

router.use(authenticate);
router.get('/', authorize(...inventoryReaders), asyncHandler(async (req, res) => ok(res, await service.listInventory(req.query), 'Inventario consultado.')));
router.get('/movimientos', authorize(...warehouseRoles), asyncHandler(async (req, res) => ok(res, await service.listMovements(req.query), 'Movimientos consultados.')));
router.post('/movimientos', authorize(...warehouseRoles), validate(movementSchema), asyncHandler(async (req, res) =>
  ok(res, await service.createMovement(req.body, { userId: req.user.sub, ip: req.ip }), 'Movimiento registrado.', 201)));
router.get('/alertas', authorize(...inventoryReaders), asyncHandler(async (req, res) => ok(res, await service.listAlerts(req.query), 'Alertas consultadas.')));
router.patch('/alertas/:id/atender', authorize(...warehouseRoles), asyncHandler(async (req, res) =>
  ok(res, await service.attendAlert(Number(req.params.id), { userId: req.user.sub, ip: req.ip }), 'Alerta atendida.')));
router.get('/lotes', authorize(...warehouseRoles), asyncHandler(async (req, res) => ok(res, await service.listLots({ upcoming: req.query.proximosAVencer === 'true' }), 'Lotes consultados.')));

export default router;
