import bcrypt from 'bcryptjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { query, transaction } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { audit } from './audit.service.js';
import { SalesReportStrategy } from './reports/sales-report.strategy.js';
import { ProductsReportStrategy } from './reports/products-report.strategy.js';
import { InventoryReportStrategy } from './reports/inventory-report.strategy.js';
import { CashReportStrategy } from './reports/cash-report.strategy.js';

const reportStrategies = new Map([
  ['ventas', new SalesReportStrategy()],
  ['productos', new ProductsReportStrategy()],
  ['inventario', new InventoryReportStrategy()],
  ['caja', new CashReportStrategy()],
]);

export async function listUsers() {
  const result = await query(`SELECT u.id_usuario AS id,u.nombre AS name,u.apellido AS surname,u.dni,u.correo AS email,
    u.usuario AS username,u.estado AS status,r.nombre AS role,r.id_rol AS "roleId"
    FROM usuario u JOIN rol r ON r.id_rol=u.id_rol ORDER BY u.nombre,u.apellido`);
  return result.rows;
}

export async function listRoles() {
  return (await query(`SELECT id_rol AS id,nombre AS name,descripcion AS description,estado AS status FROM rol ORDER BY id_rol`)).rows;
}

export async function createUser(input, actor) {
  const hash = await bcrypt.hash(input.password, 12);
  try {
    const result = await query(`INSERT INTO usuario(id_rol,nombre,apellido,dni,correo,usuario,contrasena_hash,estado)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      RETURNING id_usuario AS id,nombre AS name,apellido AS surname,dni,correo AS email,usuario AS username,estado AS status`,
    [input.roleId, input.name, input.surname, input.dni || null, input.email || null, input.username, hash, input.active === false ? 'INACTIVO' : 'ACTIVO']);
    await audit({ query }, { ...actor, action: 'USUARIO_CREADO', description: `Usuario ${input.username} creado` });
    return result.rows[0];
  } catch (error) {
    if (error.code === '23505') throw new AppError('Usuario, correo o DNI ya registrado.', 409, 'DUPLICATE_USER');
    throw error;
  }
}

export async function updateUser(id, input, actor) {
  const hash = input.password ? await bcrypt.hash(input.password, 12) : null;
  const result = await query(`UPDATE usuario SET id_rol=COALESCE($2,id_rol),nombre=COALESCE($3,nombre),
    apellido=COALESCE($4,apellido),dni=COALESCE($5,dni),correo=COALESCE($6,correo),
    usuario=COALESCE($7,usuario),contrasena_hash=COALESCE($8,contrasena_hash),
    estado=COALESCE($9,estado) WHERE id_usuario=$1
    RETURNING id_usuario AS id,nombre AS name,apellido AS surname,dni,correo AS email,usuario AS username,estado AS status`,
  [id, input.roleId, input.name, input.surname, input.dni, input.email, input.username, hash, input.active == null ? null : input.active ? 'ACTIVO' : 'INACTIVO']);
  if (!result.rowCount) throw new AppError('Usuario no encontrado.', 404, 'USER_NOT_FOUND');
  await audit({ query }, { ...actor, action: 'USUARIO_ACTUALIZADO', description: `Usuario ${id} actualizado` });
  return result.rows[0];
}

export async function getConfiguration() {
  const result = await query('SELECT clave AS key,valor AS value,descripcion AS description FROM configuracion ORDER BY clave');
  return Object.fromEntries(result.rows.map((row) => [row.key, { value: row.value, description: row.description }]));
}

const editableConfig = new Set(['IGV', 'SERIE_BOLETA', 'SERIE_FACTURA', 'DIAS_ALERTA_VENCIMIENTO', 'NOMBRE_NEGOCIO', 'RUC_NEGOCIO', 'DIRECCION_NEGOCIO']);
export async function updateConfiguration(values, actor) {
  return transaction(async (db) => {
    for (const [key, value] of Object.entries(values)) {
      if (!editableConfig.has(key)) throw new AppError(`Configuración no editable: ${key}`, 422, 'CONFIG_NOT_EDITABLE');
      await db.query(`INSERT INTO configuracion(clave,valor) VALUES ($1,$2)
        ON CONFLICT(clave) DO UPDATE SET valor=EXCLUDED.valor`, [key, String(value)]);
    }
    await audit(db, { ...actor, action: 'CONFIGURACION_ACTUALIZADA', description: `Parámetros actualizados: ${Object.keys(values).join(', ')}` });
    const result = await db.query('SELECT clave AS key,valor AS value,descripcion AS description FROM configuracion ORDER BY clave');
    return Object.fromEntries(result.rows.map((row) => [row.key, { value: row.value, description: row.description }]));
  });
}

export async function listAudit(filters) {
  const params = [];
  const where = ['1=1'];
  if (filters.userId) { params.push(filters.userId); where.push(`a.id_usuario=$${params.length}`); }
  if (filters.action) { params.push(filters.action); where.push(`a.accion=$${params.length}`); }
  if (filters.from) { params.push(filters.from); where.push(`a.fecha_hora >= $${params.length}`); }
  if (filters.to) { params.push(filters.to); where.push(`a.fecha_hora < ($${params.length}::date + INTERVAL '1 day')`); }
  const result = await query(`SELECT a.id_auditoria AS id,a.accion AS action,a.fecha_hora AS date,
    a.descripcion AS description,a.ip,COALESCE(u.usuario,'sistema') AS username
    FROM auditoria a LEFT JOIN usuario u ON u.id_usuario=a.id_usuario
    WHERE ${where.join(' AND ')} ORDER BY a.fecha_hora DESC LIMIT 500`, params);
  return result.rows;
}

export async function report(type, filters, userId, queryExecutor = query) {
  const strategy = reportStrategies.get(type);
  if (!strategy) throw new AppError('Tipo de reporte no válido.', 404, 'REPORT_NOT_FOUND');

  const rows = await strategy.generate(filters, queryExecutor);
  await queryExecutor(`INSERT INTO reporte(id_usuario,nombre,tipo,descripcion) VALUES ($1,$2,$3,$4)`,
    [userId, `Reporte de ${type}`, type.toUpperCase(), `Registros generados: ${rows.length}`]);
  return { type, generatedAt: new Date().toISOString(), rows };
}

function escapeCsvCell(value) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function exportReportCsv(
  type,
  filters,
  userId,
  {
    queryExecutor = query,
    featureEnabled = String(process.env.FEATURE_REPORT_EXPORT ?? env.features?.reportExport ?? 'false').toLowerCase() === 'true',
  } = {},
) {
  if (!featureEnabled) {
    throw new AppError('La exportación de reportes está deshabilitada por configuración.', 503, 'FEATURE_DISABLED');
  }
  const generated = await report(type, filters, userId, queryExecutor);
  const headers = generated.rows.length ? Object.keys(generated.rows[0]) : [];
  const lines = headers.length
    ? [headers.join(','), ...generated.rows.map((row) => headers.map((key) => escapeCsvCell(row[key])).join(','))]
    : [];
  return {
    filename: `reporte-${type}.csv`,
    contentType: 'text/csv; charset=utf-8',
    csv: lines.join('\n'),
    rowCount: generated.rows.length,
  };
}
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'], ...options });
    let error = '';
    child.stderr.on('data', (chunk) => { error += chunk; });
    child.on('error', () => reject(new AppError(`${command} no está disponible.`, 503, 'INTEGRATION_NOT_CONFIGURED')));
    child.on('close', (code) => code === 0 ? resolve() : reject(new AppError(error || `${command} falló.`, 500, 'BACKUP_FAILED')));
  });
}

export async function listBackups() {
  return (await query(`SELECT id_respaldo AS id,fecha_hora AS date,ubicacion AS location,tamanio_mb AS "sizeMb",
    tipo AS type,estado AS status FROM respaldo ORDER BY fecha_hora DESC`)).rows;
}

function postgresCliOptions() {
  const connection = new URL(env.databaseUrl);
  const password = decodeURIComponent(connection.password);
  return {
    args: [
      '--host', connection.hostname,
      '--port', connection.port || '5432',
      '--username', decodeURIComponent(connection.username),
      '--dbname', decodeURIComponent(connection.pathname.slice(1)),
    ],
    options: { env: { ...process.env, PGPASSWORD: password } },
  };
}

export async function createBackup(actor) {
  if (!env.backupDir || !env.databaseUrl) throw new AppError('El respaldo no está configurado.', 503, 'INTEGRATION_NOT_CONFIGURED');
  await fs.mkdir(env.backupDir, { recursive: true });
  const filename = `nova-market-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`;
  const location = path.join(env.backupDir, filename);
  const connection = postgresCliOptions();
  await run('pg_dump', ['--format=custom', '--file', location, ...connection.args], connection.options);
  const stat = await fs.stat(location);
  const result = await query(`INSERT INTO respaldo(id_usuario,ubicacion,tamanio_mb,tipo,estado)
    VALUES ($1,$2,$3,'MANUAL','COMPLETADO') RETURNING id_respaldo AS id,fecha_hora AS date,ubicacion AS location,tamanio_mb AS "sizeMb",estado AS status`,
  [actor.userId, location, stat.size / 1024 / 1024]);
  await audit({ query }, { ...actor, action: 'RESPALDO_GENERADO', description: `Respaldo ${filename} generado` });
  return result.rows[0];
}

export async function restoreBackup(id, confirmation, actor) {
  if (confirmation !== 'RESTAURAR') throw new AppError('Confirmación de restauración inválida.', 422, 'CONFIRMATION_REQUIRED');
  if (!env.backupDir || !env.databaseUrl) throw new AppError('La restauración no está configurada.', 503, 'INTEGRATION_NOT_CONFIGURED');
  const backup = await query('SELECT * FROM respaldo WHERE id_respaldo=$1 AND estado=$2', [id, 'COMPLETADO']);
  if (!backup.rowCount) throw new AppError('Respaldo no encontrado.', 404, 'BACKUP_NOT_FOUND');
  const connection = postgresCliOptions();
  await run('pg_restore', ['--clean', '--if-exists', '--no-owner', ...connection.args, backup.rows[0].ubicacion], connection.options);
  await audit({ query }, { ...actor, action: 'RESPALDO_RESTAURADO', description: `Respaldo ${id} restaurado` });
  return { id, status: 'RESTAURADO' };
}

export async function dashboardSummary() {
  const [sales, boxes, alerts, hours, recent] = await Promise.all([
    query(`SELECT COUNT(*)::int AS transactions,COALESCE(SUM(total),0) AS total FROM venta WHERE estado='PAGADA' AND fecha_hora::date=CURRENT_DATE`),
    query(`SELECT COUNT(*)::int AS open FROM cierre_caja WHERE estado='ABIERTA'`),
    query(`SELECT COUNT(*)::int AS total FROM alerta_stock WHERE estado='PENDIENTE'`),
    query(`SELECT EXTRACT(HOUR FROM fecha_hora)::int AS hour,COALESCE(SUM(total),0) AS total
      FROM venta WHERE estado='PAGADA' AND fecha_hora::date=CURRENT_DATE GROUP BY hour ORDER BY hour`),
    query(`SELECT accion AS action,descripcion AS description,fecha_hora AS date FROM auditoria ORDER BY fecha_hora DESC LIMIT 6`),
  ]);
  return {
    salesToday: Number(sales.rows[0].total), transactions: sales.rows[0].transactions,
    openCashRegisters: boxes.rows[0].open, activeAlerts: alerts.rows[0].total,
    salesByHour: hours.rows.map((row) => ({ hour: row.hour, total: Number(row.total) })),
    recentActivity: recent.rows,
  };
}
