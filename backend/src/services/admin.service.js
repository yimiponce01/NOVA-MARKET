import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { query, transaction } from '../config/database.js';
import { businessDate, businessHourSql, businessRangeUtc, pushBusinessRange } from '../utils/business-time.js';
import { AppError } from '../utils/AppError.js';
import { audit } from './audit.service.js';
import { SalesReportStrategy } from './reports/sales-report.strategy.js';
import { ProductsReportStrategy } from './reports/products-report.strategy.js';
import { InventoryReportStrategy } from './reports/inventory-report.strategy.js';
import { CashReportStrategy } from './reports/cash-report.strategy.js';
import { ReportStrategy } from './reports/report-strategy.contract.js';
import { SummaryReportStrategy } from './reports/summary-report.strategy.js';
import { TemporalReportStrategy } from './reports/temporal-report.strategy.js';
import { CategoryReportStrategy } from './reports/category-report.strategy.js';
import { ProductAnalysisReportStrategy } from './reports/product-analysis-report.strategy.js';
import { DemandInventoryReportStrategy } from './reports/demand-inventory-report.strategy.js';
import { YearOverYearReportStrategy } from './reports/year-over-year-report.strategy.js';

const reportStrategies = new Map([
  ['ventas', new SalesReportStrategy()],
  ['productos', new ProductsReportStrategy()],
  ['inventario', new InventoryReportStrategy()],
  ['caja', new CashReportStrategy()],
  // Análisis: reportes interactivos que no registran cada consulta en reporte.
  ['resumen', new SummaryReportStrategy()],
  ['temporal', new TemporalReportStrategy()],
  ['categorias', new CategoryReportStrategy()],
  ['productos-analisis', new ProductAnalysisReportStrategy()],
  ['demanda-inventario', new DemandInventoryReportStrategy()],
  ['interanual', new YearOverYearReportStrategy()],
]);
export const REPORT_TYPES = Object.freeze([...reportStrategies.keys()]);
const reportColumns = new Map([
  ['ventas', ['date', 'transactions', 'units', 'total']],
  ['productos', ['id', 'product', 'units', 'total']],
  ['inventario', ['product', 'category', 'stock', 'minimumStock', 'price', 'value']],
  ['caja', ['id', 'cashRegister', 'cashier', 'openedAt', 'closedAt', 'initialAmount', 'expectedAmount', 'countedAmount', 'diferencia', 'cashPayments', 'cardPayments', 'yapePayments', 'plinPayments']],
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

async function supabaseAdmin(path, method, body) {
  if (!env.supabaseServiceRoleKey) throw new AppError('Configura SUPABASE_SERVICE_ROLE_KEY para la administración de usuarios.', 503, 'AUTH_ADMIN_NOT_CONFIGURED');
  const response = await fetch(`${env.supabaseUrl}/auth/v1/admin/${path}`, {
    method,
    headers: { apikey: env.supabaseServiceRoleKey, Authorization: `Bearer ${env.supabaseServiceRoleKey}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new AppError(result.msg || result.message || 'Supabase no pudo administrar la cuenta.', response.status === 422 ? 409 : 502, 'AUTH_ADMIN_FAILED');
  return result;
}

export async function createUser(input, actor) {
  if (!input.email) throw new AppError('El correo es obligatorio para crear una cuenta Supabase Auth.', 422, 'EMAIL_REQUIRED');
  const duplicate = await query(`SELECT 1 FROM usuario
    WHERE usuario=$1 OR ($2::text IS NOT NULL AND dni=$2) OR lower(correo)=lower($3)
    LIMIT 1`, [input.username, input.dni || null, input.email]);
  if (duplicate.rowCount) throw new AppError('Usuario, correo o DNI ya registrado.', 409, 'DUPLICATE_USER');
  const created = await supabaseAdmin('users', 'POST', {
    email: input.email,
    password: input.password,
    email_confirm: false,
    user_metadata: { nombre: input.name, apellido: input.surname },
  });
  try {
    const profileValues = [created.id, input.roleId, input.name, input.surname, input.dni || null, input.username, input.active === false ? 'INACTIVO' : 'ACTIVO'];
    // Con PostgreSQL de Supabase el trigger de auth.users ya creó el perfil.
    let result = await query(`UPDATE usuario SET id_rol=$2,nombre=$3,apellido=$4,dni=$5,usuario=$6,estado=$7
      WHERE auth_user_id=$1
      RETURNING id_usuario AS id,nombre AS name,apellido AS surname,dni,correo AS email,usuario AS username,estado AS status`,
    profileValues);
    // Con PostgreSQL local no existe ese trigger: el backend crea el perfil vinculado.
    // Sin contraseña local: la autenticación es solo de Supabase Auth.
    if (!result.rowCount) {
      result = await query(`INSERT INTO usuario(auth_user_id,id_rol,nombre,apellido,dni,usuario,estado,correo,contrasena_hash)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'SUPABASE_AUTH_ONLY')
        RETURNING id_usuario AS id,nombre AS name,apellido AS surname,dni,correo AS email,usuario AS username,estado AS status`,
      [...profileValues, created.email || input.email]);
    }
    if (!result.rowCount) throw new AppError('Supabase creó la cuenta, pero no se pudo crear el perfil vinculado.', 502, 'PROFILE_LINK_FAILED');
    await supabaseAdmin(`users/${created.id}`, 'PUT', { email_confirm: true });
    await audit({ query }, { ...actor, action: 'USUARIO_CREADO', description: `Usuario ${input.username} creado` });
    return result.rows[0];
  } catch (error) {
    await query("UPDATE usuario SET estado='INACTIVO' WHERE auth_user_id=$1", [created.id]).catch(() => {});
    if (error.code === '23505') throw new AppError('Usuario, correo o DNI ya registrado.', 409, 'DUPLICATE_USER');
    throw error;
  }
}

export async function updateUser(id, input, actor) {
  const current = await query('SELECT auth_user_id FROM usuario WHERE id_usuario=$1', [id]);
  if (!current.rowCount || !current.rows[0].auth_user_id) throw new AppError('El usuario no tiene una cuenta Supabase vinculada.', 409, 'AUTH_ACCOUNT_NOT_LINKED');
  const authUserId = current.rows[0].auth_user_id;
  const authChanges = {};
  if (input.password) authChanges.password = input.password;
  if (input.email) { authChanges.email = input.email; authChanges.email_confirm = true; }
  if (input.name || input.surname) authChanges.user_metadata = { ...(input.name ? { nombre: input.name } : {}), ...(input.surname ? { apellido: input.surname } : {}) };
  if (Object.keys(authChanges).length) await supabaseAdmin(`users/${authUserId}`, 'PUT', authChanges);
  const result = await query(`UPDATE usuario SET id_rol=COALESCE($2,id_rol),nombre=COALESCE($3,nombre),
    apellido=COALESCE($4,apellido),dni=COALESCE($5,dni),correo=COALESCE($6,correo),
    usuario=COALESCE($7,usuario),
    estado=COALESCE($8,estado) WHERE id_usuario=$1
    RETURNING id_usuario AS id,nombre AS name,apellido AS surname,dni,correo AS email,usuario AS username,estado AS status`,
  [id, input.roleId, input.name, input.surname, input.dni, input.email, input.username, input.active == null ? null : input.active ? 'ACTIVO' : 'INACTIVO']);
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
  pushBusinessRange(where, params, 'a.fecha_hora', filters);
  const result = await query(`SELECT a.id_auditoria AS id,a.accion AS action,a.fecha_hora AS date,
    a.descripcion AS description,a.ip,COALESCE(u.usuario,'sistema') AS username
    FROM auditoria a LEFT JOIN usuario u ON u.id_usuario=a.id_usuario
    WHERE ${where.join(' AND ')} ORDER BY a.fecha_hora DESC LIMIT 500`, params);
  return result.rows;
}

/** Tipos que pueden figurar en reporte.tipo (el tipo de la estrategia en mayúsculas). */
export const REPORT_HISTORY_TYPES = Object.freeze(REPORT_TYPES.map((type) => type.toUpperCase()));

/**
 * Historial de reportes generados (tabla reporte), paginado.
 * filters: { type?, userId?, from?, to?, page, pageSize, order: 'asc'|'desc' } ya validados por la ruta;
 * from/to son días comerciales de Lima (fecha_generacion guarda hora UTC).
 */
export async function listReportHistory(filters) {
  const params = [];
  const where = ['1=1'];
  if (filters.type) { params.push(filters.type); where.push(`r.tipo=$${params.length}`); }
  if (filters.userId) { params.push(filters.userId); where.push(`r.id_usuario=$${params.length}`); }
  pushBusinessRange(where, params, 'r.fecha_generacion', filters);
  const direction = filters.order === 'asc' ? 'ASC' : 'DESC';
  const total = Number((await query(`SELECT COUNT(*) AS total FROM reporte r WHERE ${where.join(' AND ')}`, params)).rows[0].total);
  const offset = (filters.page - 1) * filters.pageSize;
  const rows = await query(`SELECT r.id_reporte AS id,r.tipo AS type,r.nombre AS name,r.descripcion AS description,
    r.estado AS status,r.fecha_generacion AS "generatedAt",r.id_usuario AS "userId",u.usuario AS username
    FROM reporte r LEFT JOIN usuario u ON u.id_usuario=r.id_usuario
    WHERE ${where.join(' AND ')}
    ORDER BY r.fecha_generacion ${direction}, r.id_reporte ${direction}
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, filters.pageSize, offset]);
  return {
    rows: rows.rows,
    page: filters.page,
    pageSize: filters.pageSize,
    total,
    totalPages: Math.ceil(total / filters.pageSize),
    order: direction.toLowerCase(),
  };
}

// Paginación de los cuatro reportes base: solo 5, 10 o 30 filas por página.
export const REPORT_PAGE_SIZES = Object.freeze([5, 10, 30]);
const PAGINATED_REPORTS = new Set(['ventas', 'productos', 'inventario', 'caja']);
// Columnas que se suman en "totales" (sobre todo el conjunto filtrado, no sobre la página).
const reportTotalColumns = new Map([
  ['ventas', ['transactions', 'units', 'total']],
  ['productos', ['units', 'total']],
  ['inventario', ['stock', 'value']],
  ['caja', ['cashPayments', 'cardPayments', 'yapePayments', 'plinPayments', 'refunds', 'diferencia']],
]);
const CONTROL_PARAMS = ['page', 'pageSize', 'historial'];

function parsePagination(type, filters) {
  const wanted = filters?.page !== undefined || filters?.pageSize !== undefined;
  if (!wanted) return null;
  if (!PAGINATED_REPORTS.has(type)) {
    throw new AppError('La paginación solo está disponible para los reportes de ventas, productos, inventario y caja.', 422, 'VALIDATION_ERROR');
  }
  const pageSize = filters.pageSize === undefined ? 5 : Number(filters.pageSize);
  if (!REPORT_PAGE_SIZES.includes(pageSize)) {
    throw new AppError('pageSize debe ser 5, 10 o 30.', 422, 'VALIDATION_ERROR');
  }
  const page = filters.page === undefined ? 1 : Number(filters.page);
  if (!Number.isInteger(page) || page < 1 || page > 100000) {
    throw new AppError('page debe ser un entero mayor o igual a 1.', 422, 'VALIDATION_ERROR');
  }
  return { page, pageSize };
}

function parseHistoryFlag(value) {
  if (value === undefined) return undefined;
  if (['false', '0'].includes(String(value))) return false;
  if (['true', '1'].includes(String(value))) return undefined;
  throw new AppError('historial debe ser true o false.', 422, 'VALIDATION_ERROR');
}

/**
 * Genera un reporte con su estrategia. Las cuatro estrategias originales
 * registran cada generación en reporte; las de análisis solo registran cuando
 * se exportan (record: true), para no llenar el historial con consultas
 * interactivas. Con page/pageSize la estrategia sigue calculando el conjunto
 * completo (orden estable) y aquí se devuelve solo la página pedida, con el
 * total de filas y los totales de todo el conjunto filtrado. historial=false
 * evita registrar los cambios de página como generaciones nuevas.
 */
export async function report(type, filters = {}, userId, queryExecutor = query, { record, now = new Date() } = {}) {
  const strategy = reportStrategies.get(type);
  if (!strategy) throw new AppError('Tipo de reporte no válido.', 404, 'REPORT_NOT_FOUND');
  const pagination = parsePagination(type, filters);
  const historyFlag = parseHistoryFlag(filters?.historial);
  const strategyFilters = Object.fromEntries(Object.entries(filters || {}).filter(([key]) => !CONTROL_PARAMS.includes(key)));

  const { rows, ...extra } = ReportStrategy.normalize(await strategy.generate(strategyFilters, queryExecutor, { now }));
  if (record ?? historyFlag ?? strategy.recordsHistory) {
    // reporte.tipo es VARCHAR(20): 'PRODUCTOS-ANALISIS' y 'DEMANDA-INVENTARIO' caben.
    await queryExecutor(`INSERT INTO reporte(id_usuario,nombre,tipo,descripcion) VALUES ($1,$2,$3,$4)`,
      [userId, `Reporte de ${type}`, type.toUpperCase(), `Registros generados: ${rows.length}`]);
  }
  if (!pagination) return { type, generatedAt: new Date().toISOString(), ...extra, rows };

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pagination.pageSize));
  const offset = (pagination.page - 1) * pagination.pageSize;
  const totals = Object.fromEntries((reportTotalColumns.get(type) || [])
    .map((column) => [column, Math.round(rows.reduce((sum, row) => sum + Number(row[column] || 0), 0) * 100) / 100]));
  return {
    type,
    generatedAt: new Date().toISOString(),
    ...extra,
    filters: { from: strategyFilters.from || null, to: strategyFilters.to || null },
    pagination: { page: pagination.page, pageSize: pagination.pageSize, total, totalPages,
      from: total ? Math.min(offset + 1, total) : 0, to: Math.min(offset + pagination.pageSize, total) },
    totals,
    rows: rows.slice(offset, offset + pagination.pageSize),
  };
}

function csvCell(value) {
  let text = value == null ? '' : String(value);
  // Spreadsheet applications may ignore leading control/space characters before
  // evaluating a formula. Prefix an apostrophe in the exported copy only.
  if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export async function exportReportCsv(type, filters, userId, {
  queryExecutor = query,
  featureEnabled = env.features.reportExport,
} = {}) {
  if (!featureEnabled) {
    throw new AppError('La exportación de reportes está deshabilitada.', 503, 'FEATURE_DISABLED');
  }
  // Reuse the report operation so its filters, strategy, and one history insert
  // remain the same for JSON and CSV exports.
  const { page: _page, pageSize: _pageSize, historial: _historial, ...exportFilters } = filters || {};
  const generated = await report(type, exportFilters, userId, queryExecutor, { record: true });
  const rows = generated.rows;
  const columns = rows.length ? Object.keys(rows[0]) : reportColumns.get(type) || [];
  const csv = columns.length
    ? [columns.map(csvCell).join(','), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(','))].join('\r\n')
    : '';
  return {
    // Los análisis indican el periodo en el nombre del archivo.
    filename: generated.filters?.from && generated.filters?.to
      ? `reporte-${type}-${generated.filters.from}_${generated.filters.to}.csv`
      : generated.filters?.date ? `reporte-${type}-${generated.filters.date}.csv` : `reporte-${type}.csv`,
    contentType: 'text/csv; charset=utf-8',
    csv,
    rowCount: rows.length,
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

export async function dashboardSummary({ now = new Date() } = {}) {
  // "Hoy" es el día comercial de Lima, no el día UTC del servidor.
  // Los indicadores consideran todos los registros como un único conjunto.
  const today = businessDate(now);
  const { start, end } = businessRangeUtc({ from: today, to: today });
  const saleHour = businessHourSql('fecha_hora');
  const [sales, boxes, alerts, hours, recent] = await Promise.all([
    query(`SELECT COUNT(*)::int AS transactions,COALESCE(SUM(total),0) AS total FROM venta
      WHERE estado='PAGADA' AND fecha_hora >= $1::timestamp AND fecha_hora < $2::timestamp`, [start, end]),
    query(`SELECT COUNT(*)::int AS open FROM cierre_caja WHERE estado='ABIERTA'`),
    query(`SELECT COUNT(*)::int AS total FROM alerta_stock a
      WHERE a.estado='PENDIENTE'`),
    query(`SELECT ${saleHour}::int AS hour,COALESCE(SUM(total),0) AS total
      FROM venta WHERE estado='PAGADA' AND fecha_hora >= $1::timestamp AND fecha_hora < $2::timestamp
      GROUP BY ${saleHour} ORDER BY 1`, [start, end]),
    query(`SELECT accion AS action,descripcion AS description,fecha_hora AS date FROM auditoria ORDER BY fecha_hora DESC LIMIT 6`),
  ]);
  return {
    salesToday: Number(sales.rows[0].total), transactions: sales.rows[0].transactions,
    openCashRegisters: boxes.rows[0].open, activeAlerts: alerts.rows[0].total,
    salesByHour: hours.rows.map((row) => ({ hour: row.hour, total: Number(row.total) })),
    recentActivity: recent.rows,
  };
}
