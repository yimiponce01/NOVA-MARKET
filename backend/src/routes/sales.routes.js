import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middlewares/auth.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { validate } from '../validators/validate.js';
import * as service from '../services/sales.service.js';
import { paymentProcessor, saleCreationService } from '../composition.js';

const sales = Router();
const receipts = Router();
const itemSchema = z.object({ productId: z.coerce.number().int().positive(), quantity: z.coerce.number().int().positive() });
const paymentSchema = z.object({
  method: z.enum(['EFECTIVO', 'TARJETA', 'YAPE', 'PLIN']),
  amount: z.coerce.number().positive(),
  receivedAmount: z.coerce.number().positive().optional().nullable(),
  reference: z.string().max(60).optional().nullable(),
});
const clientSchema = z.object({
  name: z.string().trim().min(2).max(100), surname: z.string().max(60).optional(),
  dni: z.string().regex(/^\d{8}$/).optional(), ruc: z.string().regex(/^\d{11}$/).optional(),
  address: z.string().max(150).optional(), email: z.string().email().optional(), consent: z.boolean().optional().default(false),
});
const receiptSchema = z.object({ saleId: z.coerce.number().int().positive(), type: z.enum(['BOLETA', 'FACTURA']), client: clientSchema.optional().nullable() });

sales.use(authenticate, authorize('CAJERO'));
sales.post('/', validate(z.object({ cashRegisterId: z.coerce.number().int().positive() })), asyncHandler(async (req, res) => {
  const result = await saleCreationService.create(req.body, { userId: req.user.sub, ip: req.ip }, req.get('Idempotency-Key'));
  return ok(res, result.sale, result.replayed ? 'Reintento de venta recuperado.' : 'Venta iniciada.', result.replayed ? 200 : 201);
}));
sales.get('/:id', asyncHandler(async (req, res) => ok(res, await service.getSale(Number(req.params.id), req.user.sub), 'Venta consultada.')));
sales.post('/:id/items', validate(itemSchema), asyncHandler(async (req, res) =>
  ok(res, await service.setSaleItem(Number(req.params.id), req.body, { userId: req.user.sub, ip: req.ip }), 'Producto actualizado en la venta.')));
sales.delete('/:id/items/:detailId', asyncHandler(async (req, res) =>
  ok(res, await service.removeSaleItem(Number(req.params.id), Number(req.params.detailId), { userId: req.user.sub, ip: req.ip }), 'Producto retirado.')));
sales.post('/:id/pagos', validate(paymentSchema), asyncHandler(async (req, res) =>
  ok(res, await service.addPayment(Number(req.params.id), {
    ...req.body,
    idempotencyKey: parseIdempotencyKey(req.get('Idempotency-Key')),
  }, { userId: req.user.sub, ip: req.ip }, { paymentProcessor }), 'Pago registrado.', 201)));
sales.post('/:id/confirmar', asyncHandler(async (req, res) =>
  ok(res, await service.confirmSale(Number(req.params.id), { userId: req.user.sub, ip: req.ip }), 'Venta confirmada.')));
sales.post('/:id/anular', asyncHandler(async (req, res) =>
  ok(res, await service.cancelSale(Number(req.params.id), { userId: req.user.sub, ip: req.ip }), 'Venta anulada.')));

receipts.use(authenticate);
receipts.post('/', authorize('CAJERO'), validate(receiptSchema), asyncHandler(async (req, res) =>
  ok(res, await service.issueReceipt(req.body, { userId: req.user.sub, ip: req.ip }), 'Comprobante generado localmente.', 201)));
receipts.get('/', authorize('CAJERO', 'ADMINISTRADOR'), asyncHandler(async (req, res) => ok(res, await service.listReceipts(req.query), 'Comprobantes consultados.')));
receipts.get('/:id', authorize('CAJERO', 'ADMINISTRADOR'), asyncHandler(async (req, res) => ok(res, await service.getReceipt(Number(req.params.id)), 'Comprobante consultado.')));

export { sales, receipts };

function parseIdempotencyKey(value) {
  const parsed = z.string().uuid().safeParse(value);
  if (!parsed.success) {
    throw new AppError('Se requiere una clave UUID válida en el encabezado Idempotency-Key.', 400, 'IDEMPOTENCY_KEY_REQUIRED');
  }
  return parsed.data;
}
