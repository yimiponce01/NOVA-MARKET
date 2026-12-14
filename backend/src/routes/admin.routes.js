import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middlewares/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { validate } from '../validators/validate.js';
import * as service from '../services/admin.service.js';

const users = Router();
const admin = Router();
const userSchema = z.object({
  roleId: z.coerce.number().int().positive(), name: z.string().trim().min(2).max(60),
  surname: z.string().trim().min(2).max(60), dni: z.string().regex(/^\d{8}$/).optional().nullable(),
  email: z.string().email().optional().nullable(), username: z.string().trim().min(3).max(30),
  password: z.string().min(8).max(100), active: z.boolean().optional(),
});

users.use(authenticate, authorize('ADMINISTRADOR'));
users.get('/', asyncHandler(async (_req, res) => ok(res, await service.listUsers(), 'Usuarios consultados.')));
users.post('/', validate(userSchema.extend({ email: z.string().email() })), asyncHandler(async (req, res) =>
  ok(res, await service.createUser(req.body, { userId: req.user.sub, ip: req.ip }), 'Usuario creado.', 201)));
users.put('/:id', validate(userSchema.partial()), asyncHandler(async (req, res) =>
  ok(res, await service.updateUser(Number(req.params.id), req.body, { userId: req.user.sub, ip: req.ip }), 'Usuario actualizado.')));

admin.get('/roles', authenticate, authorize('ADMINISTRADOR'), asyncHandler(async (_req, res) => ok(res, await service.listRoles(), 'Roles consultados.')));
admin.get('/configuracion', authenticate, authorize('ADMINISTRADOR'), asyncHandler(async (_req, res) => ok(res, await service.getConfiguration(), 'Configuración consultada.')));
admin.put('/configuracion', authenticate, authorize('ADMINISTRADOR'), validate(z.record(z.union([z.string(), z.number()]))), asyncHandler(async (req, res) =>
  ok(res, await service.updateConfiguration(req.body, { userId: req.user.sub, ip: req.ip }), 'Configuración actualizada.')));
admin.get('/auditoria', authenticate, authorize('ADMINISTRADOR'), asyncHandler(async (req, res) => ok(res, await service.listAudit(req.query), 'Auditoría consultada.')));
// Historial de reportes: se registra antes de /reportes/:tipo para que "historial" no se tome como tipo.
const reportHistorySchema = z.object({
  type: z.string().trim().toUpperCase().pipe(z.enum(service.REPORT_HISTORY_TYPES)).optional(),
  userId: z.coerce.number().int().positive().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  order: z.enum(['asc', 'desc']).default('desc'),
}).strict();
admin.get('/reportes/historial', authenticate, authorize('ADMINISTRADOR'), validate(reportHistorySchema, 'query'), asyncHandler(async (req, res) =>
  ok(res, await service.listReportHistory(req.query), 'Historial de reportes consultado.')));
admin.get('/reportes/:tipo/export', authenticate, authorize('ADMINISTRADOR'), asyncHandler(async (req, res) => {
  const exported = await service.exportReportCsv(req.params.tipo, req.query, req.user.sub);
  res.setHeader('Content-Type', exported.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).send(exported.csv);
}));
admin.get('/reportes/:tipo', authenticate, authorize('ADMINISTRADOR'), asyncHandler(async (req, res) =>
  ok(res, await service.report(req.params.tipo, req.query, req.user.sub), 'Reporte generado.')));
admin.get('/respaldos', authenticate, authorize('ADMINISTRADOR'), asyncHandler(async (_req, res) => ok(res, await service.listBackups(), 'Respaldos consultados.')));
admin.post('/respaldos', authenticate, authorize('ADMINISTRADOR'), asyncHandler(async (req, res) =>
  ok(res, await service.createBackup({ userId: req.user.sub, ip: req.ip }), 'Respaldo generado.', 201)));
admin.post('/respaldos/:id/restaurar', authenticate, authorize('ADMINISTRADOR'), validate(z.object({ confirmation: z.literal('RESTAURAR') })), asyncHandler(async (req, res) =>
  ok(res, await service.restoreBackup(Number(req.params.id), req.body.confirmation, { userId: req.user.sub, ip: req.ip }), 'Respaldo restaurado.')));

export { users, admin };
