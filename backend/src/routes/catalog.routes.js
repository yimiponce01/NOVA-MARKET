import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middlewares/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { validate } from '../validators/validate.js';
import { productCreateSchema, productUpdateSchema } from '../validators/product.validator.js';
import * as service from '../services/catalog.service.js';
import { catalogService } from '../composition.js';

const router = Router();
// Alta y edición de productos y categorías: solo ADMINISTRADOR.
const managementRoles = ['ADMINISTRADOR'];
const categorySchema = z.object({ name: z.string().trim().min(2).max(60), description: z.string().max(150).optional().nullable(), active: z.boolean().optional() });

router.get('/productos', authenticate, asyncHandler(async (req, res) => ok(res, await service.listProducts(req.query), 'Productos consultados.')));
router.post('/productos', authenticate, authorize(...managementRoles), validate(productCreateSchema), asyncHandler(async (req, res) =>
  ok(res, await catalogService.createProduct(req.body, { userId: req.user.sub, ip: req.ip }), 'Producto creado.', 201)));
router.put('/productos/:id', authenticate, authorize(...managementRoles), validate(productUpdateSchema), asyncHandler(async (req, res) =>
  ok(res, await service.updateProduct(Number(req.params.id), req.body, { userId: req.user.sub, ip: req.ip }), 'Producto actualizado.')));
router.get('/categorias', authenticate, asyncHandler(async (_req, res) => ok(res, await service.listCategories(), 'Categorías consultadas.')));
router.post('/categorias', authenticate, authorize(...managementRoles), validate(categorySchema.omit({ active: true })), asyncHandler(async (req, res) =>
  ok(res, await service.createCategory(req.body, { userId: req.user.sub, ip: req.ip }), 'Categoría creada.', 201)));
router.put('/categorias/:id', authenticate, authorize(...managementRoles), validate(categorySchema.partial()), asyncHandler(async (req, res) =>
  ok(res, await service.updateCategory(Number(req.params.id), req.body, { userId: req.user.sub, ip: req.ip }), 'Categoría actualizada.')));

export default router;
