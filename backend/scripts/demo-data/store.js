import { CHRISTIAN, DEMO_START, MAX_TOTAL_CENTS, MIN_TOTAL_CENTS } from './plan.js';

/**
 * Escritura, verificación y reversión de lotes DEMO.
 *
 * Todas las operaciones de escritura se ejecutan en UNA transacción con un
 * bloqueo de asesoría propio (no el del migrador): o se aplica todo o nada.
 * Solo se tocan filas del lote DEMO indicado; los datos reales no se leen
 * para modificarlos y la reversión se niega si algún dato real depende del lote.
 */
export const DEMO_LOCK_KEY = [0x4e4f5641, 0x44454d4f]; // 'NOVA' 'DEMO'
export const LEGACY_LABEL = 'DEMO-SEED-HEREDADO';
export const DEMO_USERNAME = 'demo_analitica';
export const DEMO_CASH_CODE = 'DEMO-AN';
export const DEMO_RECEIPT_SERIES = 'DEMO';
export const CHUNK = 4000;

export class DemoDataError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

const cents = (value) => (value / 100).toFixed(2);

async function insertRows(db, table, columns, types, rows, returning = null) {
  const out = [];
  for (let offset = 0; offset < rows.length; offset += CHUNK) {
    const chunk = rows.slice(offset, offset + CHUNK);
    const arrays = columns.map((_, index) => chunk.map((row) => row[index]));
    const result = await db.query(`INSERT INTO public.${table} (${columns.join(', ')})
      SELECT * FROM unnest(${types.map((type, index) => `$${index + 1}::${type}[]`).join(', ')})
      ${returning ? `RETURNING ${returning}` : ''}`, arrays);
    if (returning) out.push(...result.rows);
  }
  return out;
}

async function allocateIds(db, table, column, count) {
  if (!count) return [];
  const result = await db.query(`SELECT nextval(pg_get_serial_sequence($1, $2))::bigint AS id FROM generate_series(1, $3)`,
    [`public.${table}`, column, count]);
  return result.rows.map((row) => Number(row.id)).sort((a, b) => a - b);
}

export async function lockDemo(db) {
  await db.query('SELECT pg_advisory_xact_lock($1, $2)', DEMO_LOCK_KEY);
}

export async function assertDemoSchema(db) {
  const table = await db.query(`SELECT to_regclass('public.lote_datos_demo') AS name`);
  if (!table.rows[0].name) {
    throw new DemoDataError('Falta la migración 010_demo_data_batches.sql (tabla lote_datos_demo). Ejecuta las migraciones primero.', 'DEMO_SCHEMA_MISSING');
  }
}

export async function findBatch(db, label) {
  const result = await db.query(`SELECT id_lote_demo AS id, etiqueta AS label, tipo AS type, semilla AS seed, parametros AS parameters, creado_en AS "createdAt"
    FROM public.lote_datos_demo WHERE etiqueta = $1`, [label]);
  return result.rows[0] || null;
}

/** Colisiones del plan con datos existentes (sin modificar nada). */
export async function planConflicts(db, plan) {
  const conflicts = [];
  const dnis = plan.customers.map((customer) => customer.dni);
  const customerDni = await db.query(`SELECT dni FROM public.cliente WHERE dni = ANY($1::char(8)[])`, [dnis]);
  if (customerDni.rowCount) conflicts.push(`DNI ya registrados en cliente: ${customerDni.rows.map((row) => row.dni).join(', ')}`);
  const userDni = await db.query(`SELECT dni FROM public.usuario WHERE dni = ANY($1::char(8)[])`, [dnis]);
  if (userDni.rowCount) conflicts.push(`DNI ya registrados en usuario: ${userDni.rows.map((row) => row.dni).join(', ')}`);
  const codes = await db.query(`SELECT codigo_barra FROM public.producto WHERE codigo_barra = ANY($1::text[])`, [plan.products.map((product) => product.code)]);
  if (codes.rowCount) conflicts.push(`Códigos de producto ya existentes: ${codes.rows.map((row) => row.codigo_barra).join(', ')}`);
  const user = await db.query(`SELECT 1 FROM public.usuario WHERE usuario = $1`, [DEMO_USERNAME]);
  if (user.rowCount) conflicts.push(`El usuario ${DEMO_USERNAME} ya existe.`);
  const cash = await db.query(`SELECT 1 FROM public.caja WHERE codigo = $1`, [DEMO_CASH_CODE]);
  if (cash.rowCount) conflicts.push(`La caja ${DEMO_CASH_CODE} ya existe.`);
  const role = await db.query(`SELECT 1 FROM public.rol WHERE nombre = 'CAJERO'`);
  if (!role.rowCount) conflicts.push('No existe el rol CAJERO.');
  return conflicts;
}

/** Categorías: reutiliza las existentes por nombre; las que falten se crean como 'DEMO | nombre' en el lote. */
async function resolveCategories(db, plan, batchId) {
  const names = [...new Set(plan.products.map((product) => product.category))];
  const ids = new Map();
  const created = [];
  for (const name of names) {
    const existing = await db.query(`SELECT id_categoria FROM public.categoria WHERE nombre = $1`, [name]);
    if (existing.rowCount) { ids.set(name, existing.rows[0].id_categoria); continue; }
    const demoName = `DEMO | ${name}`;
    const demo = await db.query(`SELECT id_categoria, id_lote_demo FROM public.categoria WHERE nombre = $1`, [demoName]);
    if (demo.rowCount) {
      if (demo.rows[0].id_lote_demo === null) throw new DemoDataError(`La categoría ${demoName} existe y no es DEMO.`, 'DEMO_CONFLICT');
      ids.set(name, demo.rows[0].id_categoria);
      continue;
    }
    const inserted = await db.query(`INSERT INTO public.categoria (nombre, descripcion, estado, id_lote_demo)
      VALUES ($1, 'Categoría de datos DEMO (ficticios)', 'ACTIVO', $2) RETURNING id_categoria`, [demoName, batchId]);
    ids.set(name, inserted.rows[0].id_categoria);
    created.push(demoName);
  }
  return { ids, created };
}

/** Inserta el plan completo dentro de la transacción actual. */
export async function applyPlan(db, plan, { label, description }) {
  const batch = await db.query(`INSERT INTO public.lote_datos_demo (etiqueta, tipo, semilla, descripcion, parametros)
    VALUES ($1, 'GENERADO', $2, $3, $4::jsonb) RETURNING id_lote_demo`,
  [label, plan.seed, description, JSON.stringify({ until: plan.until, start: plan.start, summary: plan.summary })]);
  const batchId = batch.rows[0].id_lote_demo;

  const role = (await db.query(`SELECT id_rol FROM public.rol WHERE nombre = 'CAJERO'`)).rows[0].id_rol;
  // Usuario sin acceso: INACTIVO, sin vínculo con Supabase Auth y sin hash válido.
  const userId = (await db.query(`INSERT INTO public.usuario (id_rol, nombre, apellido, usuario, contrasena_hash, estado, id_lote_demo)
    VALUES ($1, 'DEMO', 'Analítica', $2, 'DEMO_SIN_ACCESO', 'INACTIVO', $3) RETURNING id_usuario`, [role, DEMO_USERNAME, batchId])).rows[0].id_usuario;
  const cashId = (await db.query(`INSERT INTO public.caja (codigo, descripcion, estado, id_lote_demo)
    VALUES ($1, 'Caja DEMO para análisis (no operativa)', 'INACTIVA', $2) RETURNING id_caja`, [DEMO_CASH_CODE, batchId])).rows[0].id_caja;
  const { ids: categoryIds, created: createdCategories } = await resolveCategories(db, plan, batchId);

  // Productos DEMO INACTIVOS: el POS rechaza venderlos en ventas reales.
  const productIds = await allocateIds(db, 'producto', 'id_producto', plan.products.length);
  const productId = new Map(plan.products.map((product, index) => [product.code, productIds[index]]));
  await insertRows(db, 'producto',
    ['id_producto', 'id_categoria', 'codigo_barra', 'nombre', 'descripcion', 'precio_venta', 'stock_minimo', 'estado', 'id_lote_demo'],
    ['int', 'int', 'text', 'text', 'text', 'numeric', 'int', 'text', 'int'],
    plan.products.map((product) => [productId.get(product.code), categoryIds.get(product.category), product.code, product.name,
      'Producto ficticio de datos DEMO', cents(product.priceCents), product.minimumStock, 'INACTIVO', batchId]));

  const customerIds = await allocateIds(db, 'cliente', 'id_cliente', plan.customers.length);
  const customerId = new Map(plan.customers.map((customer, index) => [customer.key, customerIds[index]]));
  await insertRows(db, 'cliente',
    ['id_cliente', 'nombre', 'apellido', 'dni', 'tipo_cliente', 'estado', 'fecha_nacimiento', 'id_lote_demo'],
    ['int', 'text', 'text', 'text', 'text', 'text', 'date', 'int'],
    plan.customers.map((customer) => [customerId.get(customer.key), customer.nombre, customer.apellido, customer.dni, 'NATURAL', 'ACTIVO', customer.birthDate, batchId]));

  const startNumber = Number((await db.query(`SELECT COALESCE(MAX(numero::bigint), 0) AS n FROM public.comprobante
    WHERE tipo = 'BOLETA' AND serie = $1 AND numero ~ '^[0-9]+$'`, [DEMO_RECEIPT_SERIES])).rows[0].n);
  if (startNumber + plan.sales.length > 99_999_999) throw new DemoDataError('La serie DEMO no tiene numeración suficiente.', 'DEMO_CONFLICT');

  const saleIds = await allocateIds(db, 'venta', 'id_venta', plan.sales.length);
  const numbers = plan.sales.map((_, index) => String(startNumber + index + 1).padStart(8, '0'));
  await insertRows(db, 'venta',
    ['id_venta', 'id_cliente', 'id_usuario', 'id_caja', 'fecha_hora', 'tipo_comprobante', 'serie', 'numero', 'total', 'estado', 'id_lote_demo'],
    ['bigint', 'int', 'int', 'int', 'timestamp', 'text', 'text', 'text', 'numeric', 'text', 'int'],
    plan.sales.map((sale, index) => [saleIds[index], sale.customerKey ? customerId.get(sale.customerKey) : null, userId, cashId, sale.at,
      'BOLETA', DEMO_RECEIPT_SERIES, numbers[index], cents(sale.totalCents), 'PAGADA', batchId]));
  await insertRows(db, 'detalle_venta',
    ['id_venta', 'id_producto', 'cantidad', 'precio_unitario', 'subtotal'],
    ['bigint', 'int', 'int', 'numeric', 'numeric'],
    plan.sales.flatMap((sale, index) => sale.items.map((item) => [saleIds[index], productId.get(item.code), item.quantity, cents(item.unitCents), cents(item.subtotalCents)])));
  await insertRows(db, 'pago',
    ['id_venta', 'fecha_pago', 'monto', 'monto_recibido', 'metodo_pago', 'estado', 'referencia'],
    ['bigint', 'timestamp', 'numeric', 'numeric', 'text', 'text', 'text'],
    plan.sales.map((sale, index) => [saleIds[index], sale.at, cents(sale.payment.amountCents),
      sale.payment.receivedCents === null ? null : cents(sale.payment.receivedCents), sale.payment.method, 'APROBADO', `DEMO:${label}`.slice(0, 60)]));
  await insertRows(db, 'comprobante',
    ['id_venta', 'tipo', 'serie', 'numero', 'fecha_emision', 'monto_total', 'estado'],
    ['bigint', 'text', 'text', 'text', 'timestamp', 'numeric', 'text'],
    plan.sales.map((sale, index) => [saleIds[index], 'BOLETA', DEMO_RECEIPT_SERIES, numbers[index], sale.at, cents(sale.totalCents), 'GENERADO']));

  // Movimientos: reposiciones (INGRESO) y salidas por venta, con fecha coherente.
  const movements = [
    ...plan.restocks.map((restock) => [productId.get(restock.code), userId, 'INGRESO', restock.quantity, restock.at, 'Reposición DEMO', `DEMO:${label}`.slice(0, 50), batchId]),
    ...plan.sales.flatMap((sale, index) => sale.items.map((item) => [productId.get(item.code), userId, 'SALIDA_VENTA', item.quantity, sale.at, 'Venta confirmada', `VENTA-${saleIds[index]}`, batchId])),
  ].sort((a, b) => (a[4] < b[4] ? -1 : a[4] > b[4] ? 1 : 0));
  await insertRows(db, 'movimiento_inventario',
    ['id_producto', 'id_usuario', 'tipo_movimiento', 'cantidad', 'fecha', 'motivo', 'referencia', 'id_lote_demo'],
    ['int', 'int', 'text', 'int', 'timestamp', 'text', 'text', 'int'], movements);

  // Inventario final (una fila por producto DEMO). El trigger de alertas actúa con sus reglas normales.
  await insertRows(db, 'inventario',
    ['id_producto', 'stock_actual', 'stock_minimo', 'stock_maximo', 'ubicacion'],
    ['int', 'int', 'int', 'int', 'text'],
    plan.products.map((product) => [productId.get(product.code), plan.finalStock[product.code], product.minimumStock, product.reorderLot * 4, 'DEMO']));
  await insertRows(db, 'lote',
    ['id_producto', 'numero_lote', 'fecha_vencimiento', 'cantidad', 'fecha_ingreso', 'estado', 'id_lote_demo'],
    ['int', 'text', 'date', 'int', 'date', 'text', 'int'],
    plan.lots.map((lot) => [productId.get(lot.code), lot.number, lot.expiresOn, lot.quantity, lot.receivedOn, 'VIGENTE', batchId]));

  await insertRows(db, 'cierre_caja',
    ['id_caja', 'id_usuario', 'fecha_apertura', 'fecha_cierre', 'monto_inicial', 'monto_esperado', 'monto_final', 'diferencia', 'observacion', 'estado', 'id_lote_demo'],
    ['int', 'int', 'timestamp', 'timestamp', 'numeric', 'numeric', 'numeric', 'numeric', 'text', 'text', 'int'],
    plan.shifts.map((shift) => [cashId, userId, shift.openedAt, shift.closedAt, cents(shift.initialCents), cents(shift.expectedCents),
      cents(shift.countedCents), cents(shift.differenceCents), shift.observation, 'CERRADA', batchId]));

  return { batchId, userId, cashId, createdCategories, receipts: { series: DEMO_RECEIPT_SERIES, from: numbers[0], to: numbers.at(-1) } };
}

/** Conteo de filas por tabla de un lote. */
export async function batchCounts(db, batchId) {
  const marked = ['usuario', 'cliente', 'categoria', 'producto', 'proveedor', 'orden_compra', 'lote', 'caja', 'cierre_caja', 'venta', 'movimiento_inventario'];
  const counts = {};
  for (const table of marked) {
    counts[table] = Number((await db.query(`SELECT count(*)::int AS n FROM public.${table} WHERE id_lote_demo = $1`, [batchId])).rows[0].n);
  }
  const children = {
    detalle_venta: `SELECT count(*)::int AS n FROM public.detalle_venta d JOIN public.venta v ON v.id_venta = d.id_venta WHERE v.id_lote_demo = $1`,
    pago: `SELECT count(*)::int AS n FROM public.pago p JOIN public.venta v ON v.id_venta = p.id_venta WHERE v.id_lote_demo = $1`,
    comprobante: `SELECT count(*)::int AS n FROM public.comprobante c JOIN public.venta v ON v.id_venta = c.id_venta WHERE v.id_lote_demo = $1`,
    inventario: `SELECT count(*)::int AS n FROM public.inventario i JOIN public.producto p ON p.id_producto = i.id_producto WHERE p.id_lote_demo = $1`,
    alerta_stock: `SELECT count(*)::int AS n FROM public.alerta_stock a JOIN public.producto p ON p.id_producto = a.id_producto WHERE p.id_lote_demo = $1`,
    felicitacion_cumpleanos: `SELECT count(*)::int AS n FROM public.felicitacion_cumpleanos f JOIN public.cliente c ON c.id_cliente = f.id_cliente WHERE c.id_lote_demo = $1`,
  };
  for (const [table, sql] of Object.entries(children)) {
    const exists = (await db.query(`SELECT to_regclass($1) AS name`, [`public.${table}`])).rows[0].name;
    counts[table] = exists ? Number((await db.query(sql, [batchId])).rows[0].n) : 0;
  }
  return counts;
}

/** Datos reales que dependen de filas del lote: impiden revertir sin perder información real. */
export async function realDependencies(db, batchId) {
  const checks = {
    'ventas reales con cliente DEMO': `SELECT count(*)::int AS n FROM public.venta v JOIN public.cliente c ON c.id_cliente = v.id_cliente
      WHERE c.id_lote_demo = $1 AND v.id_lote_demo IS NULL`,
    'ventas reales en caja o con usuario DEMO': `SELECT count(*)::int AS n FROM public.venta v
      LEFT JOIN public.caja c ON c.id_caja = v.id_caja LEFT JOIN public.usuario u ON u.id_usuario = v.id_usuario
      WHERE v.id_lote_demo IS NULL AND (c.id_lote_demo = $1 OR u.id_lote_demo = $1)`,
    'líneas de ventas reales con producto DEMO': `SELECT count(*)::int AS n FROM public.detalle_venta d JOIN public.venta v ON v.id_venta = d.id_venta
      JOIN public.producto p ON p.id_producto = d.id_producto WHERE p.id_lote_demo = $1 AND v.id_lote_demo IS NULL`,
    'movimientos reales de producto DEMO': `SELECT count(*)::int AS n FROM public.movimiento_inventario m JOIN public.producto p ON p.id_producto = m.id_producto
      WHERE p.id_lote_demo = $1 AND m.id_lote_demo IS NULL`,
    'turnos reales en caja DEMO': `SELECT count(*)::int AS n FROM public.cierre_caja cc JOIN public.caja c ON c.id_caja = cc.id_caja
      WHERE c.id_lote_demo = $1 AND cc.id_lote_demo IS NULL`,
    'productos reales en categoría DEMO': `SELECT count(*)::int AS n FROM public.producto p JOIN public.categoria c ON c.id_categoria = p.id_categoria
      WHERE c.id_lote_demo = $1 AND p.id_lote_demo IS NULL`,
    'órdenes de compra con producto DEMO': `SELECT count(*)::int AS n FROM public.detalle_orden_compra d JOIN public.producto p ON p.id_producto = d.id_producto
      WHERE p.id_lote_demo = $1`,
    'registros de auditoría, reportes o respaldos del usuario DEMO': `SELECT
      (SELECT count(*) FROM public.auditoria a JOIN public.usuario u ON u.id_usuario = a.id_usuario WHERE u.id_lote_demo = $1)
      + (SELECT count(*) FROM public.reporte r JOIN public.usuario u ON u.id_usuario = r.id_usuario WHERE u.id_lote_demo = $1)
      + (SELECT count(*) FROM public.respaldo r JOIN public.usuario u ON u.id_usuario = r.id_usuario WHERE u.id_lote_demo = $1) AS n`,
  };
  const found = {};
  for (const [name, sql] of Object.entries(checks)) {
    const n = Number((await db.query(sql, [batchId])).rows[0].n);
    if (n) found[name] = n;
  }
  return found;
}

/** Elimina solo las filas del lote GENERADO, en orden compatible con las claves foráneas. */
export async function revertBatch(db, batch) {
  if (batch.type !== 'GENERADO') {
    throw new DemoDataError(`El lote ${batch.label} es ${batch.type}: sus filas no se eliminan (usa unclassify-legacy para quitar solo la marca).`, 'DEMO_BATCH_PROTECTED');
  }
  const dependencies = await realDependencies(db, batch.id);
  if (Object.keys(dependencies).length) {
    throw new DemoDataError(`No se revierte: hay datos reales que dependen del lote: ${JSON.stringify(dependencies)}`, 'DEMO_HAS_REAL_DEPENDENCIES');
  }
  const id = batch.id;
  const deleted = {};
  const run = async (name, sql) => { deleted[name] = (await db.query(sql, [id])).rowCount; };
  await run('comprobante', `DELETE FROM public.comprobante c USING public.venta v WHERE v.id_venta = c.id_venta AND v.id_lote_demo = $1`);
  await run('pago', `DELETE FROM public.pago p USING public.venta v WHERE v.id_venta = p.id_venta AND v.id_lote_demo = $1`);
  await run('detalle_venta', `DELETE FROM public.detalle_venta d USING public.venta v WHERE v.id_venta = d.id_venta AND v.id_lote_demo = $1`);
  const idempotency = (await db.query(`SELECT to_regclass('public.venta_idempotencia') AS name`)).rows[0].name;
  if (idempotency) await run('venta_idempotencia', `DELETE FROM public.venta_idempotencia i USING public.venta v WHERE v.id_venta = i.id_venta AND v.id_lote_demo = $1`);
  await run('venta', `DELETE FROM public.venta WHERE id_lote_demo = $1`);
  await run('cierre_caja', `DELETE FROM public.cierre_caja WHERE id_lote_demo = $1`);
  await run('movimiento_inventario', `DELETE FROM public.movimiento_inventario WHERE id_lote_demo = $1`);
  await run('alerta_stock', `DELETE FROM public.alerta_stock a USING public.producto p WHERE p.id_producto = a.id_producto AND p.id_lote_demo = $1`);
  await run('lote', `DELETE FROM public.lote WHERE id_lote_demo = $1`);
  await run('inventario', `DELETE FROM public.inventario i USING public.producto p WHERE p.id_producto = i.id_producto AND p.id_lote_demo = $1`);
  await run('felicitacion_cumpleanos', `DELETE FROM public.felicitacion_cumpleanos f USING public.cliente c WHERE c.id_cliente = f.id_cliente AND c.id_lote_demo = $1`);
  await run('producto', `DELETE FROM public.producto WHERE id_lote_demo = $1`);
  await run('categoria', `DELETE FROM public.categoria WHERE id_lote_demo = $1`);
  await run('cliente', `DELETE FROM public.cliente WHERE id_lote_demo = $1`);
  await run('caja', `DELETE FROM public.caja WHERE id_lote_demo = $1`);
  await run('usuario', `DELETE FROM public.usuario WHERE id_lote_demo = $1`);
  await run('orden_compra', `DELETE FROM public.orden_compra WHERE id_lote_demo = $1`);
  await run('proveedor', `DELETE FROM public.proveedor WHERE id_lote_demo = $1`);
  const remaining = await batchCounts(db, id);
  if (Object.values(remaining).some((n) => n > 0)) {
    throw new DemoDataError(`Quedaron filas del lote tras revertir: ${JSON.stringify(remaining)}`, 'DEMO_REVERT_INCOMPLETE');
  }
  await db.query('DELETE FROM public.lote_datos_demo WHERE id_lote_demo = $1', [id]);
  return deleted;
}

/** Filas DEMO-SEED antiguas (scripts/seed-demo.js) identificadas por sus marcadores. */
export const LEGACY_MARKERS = Object.freeze({
  usuario: `usuario = 'demo_cajero'`,
  cliente: `correo = 'cliente.demo@nova.test'`,
  categoria: `nombre = 'DEMO | Muestras'`,
  producto: `codigo_barra IN ('DEMO-AGUA-01', 'DEMO-GALLETA-01', 'DEMO-ARROZ-01')`,
  proveedor: `ruc = '20999999999'`,
  orden_compra: `observacion LIKE 'DEMO-SEED:%'`,
  lote: `numero_lote = 'DEMO-LOT-001'`,
  cierre_caja: `observacion LIKE 'DEMO-SEED:%'`,
  venta: `id_venta IN (SELECT p.id_venta FROM public.pago p WHERE p.referencia LIKE 'DEMO-SEED:%')`,
  movimiento_inventario: `referencia LIKE 'DEMO-SEED:%'`,
});

export async function legacyCandidates(db) {
  const out = {};
  for (const [table, condition] of Object.entries(LEGACY_MARKERS)) {
    const key = { usuario: 'id_usuario', cliente: 'id_cliente', categoria: 'id_categoria', producto: 'id_producto', proveedor: 'id_proveedor',
      orden_compra: 'id_orden', lote: 'id_lote', cierre_caja: 'id_cierre', venta: 'id_venta', movimiento_inventario: 'id_movimiento' }[table];
    const result = await db.query(`SELECT ${key}::bigint AS id FROM public.${table} WHERE (${condition}) AND id_lote_demo IS NULL ORDER BY 1`);
    out[table] = result.rows.map((row) => Number(row.id));
  }
  return out;
}

/** Marca las filas DEMO-SEED con un lote HEREDADO. Solo cambia id_lote_demo. */
export async function classifyLegacy(db) {
  let batch = await findBatch(db, LEGACY_LABEL);
  if (!batch) {
    await db.query(`INSERT INTO public.lote_datos_demo (etiqueta, tipo, descripcion)
      VALUES ($1, 'HEREDADO', 'Filas DEMO-SEED creadas por scripts/seed-demo.js antes de la migración 010; contenido sin cambios.')`, [LEGACY_LABEL]);
    batch = await findBatch(db, LEGACY_LABEL);
  }
  const updated = {};
  for (const [table, condition] of Object.entries(LEGACY_MARKERS)) {
    updated[table] = (await db.query(`UPDATE public.${table} SET id_lote_demo = $1 WHERE (${condition}) AND id_lote_demo IS NULL`, [batch.id])).rowCount;
  }
  return { batch, updated };
}

/** Quita la marca HEREDADO (deja las filas exactamente como estaban antes de clasificar). */
export async function unclassifyLegacy(db) {
  const batch = await findBatch(db, LEGACY_LABEL);
  if (!batch) return { batch: null, updated: {} };
  const updated = {};
  for (const table of Object.keys(LEGACY_MARKERS)) {
    updated[table] = (await db.query(`UPDATE public.${table} SET id_lote_demo = NULL WHERE id_lote_demo = $1`, [batch.id])).rowCount;
  }
  await db.query('DELETE FROM public.lote_datos_demo WHERE id_lote_demo = $1', [batch.id]);
  return { batch, updated };
}

/** Invariantes de un lote GENERADO (solo lectura). Devuelve la lista de fallos. */
export async function verifyBatch(db, batch, { christianDni = '79898999' } = {}) {
  const failures = [];
  const one = async (sql, params = [batch.id]) => (await db.query(sql, params)).rows[0];
  const check = (condition, message) => { if (!condition) failures.push(message); };

  const christian = await one(`SELECT
      count(*) FILTER (WHERE v.fecha_hora >= TIMESTAMP '2026-01-01 05:00:00' AND v.fecha_hora < TIMESTAMP '2027-01-01 05:00:00' AND v.estado = 'PAGADA')::int AS y2026,
      count(*) FILTER (WHERE v.fecha_hora >= TIMESTAMP '2025-01-01 05:00:00' AND v.fecha_hora < TIMESTAMP '2026-01-01 05:00:00' AND v.estado = 'PAGADA')::int AS y2025,
      count(v.id_venta)::int AS total
    FROM public.cliente c LEFT JOIN public.venta v ON v.id_cliente = c.id_cliente
    WHERE c.dni = $2 AND c.id_lote_demo = $1`, [batch.id, christianDni]);
  check(christian.y2026 === 499, `Christian debe tener 499 compras pagadas en 2026 (tiene ${christian.y2026}).`);
  check(christian.y2025 === CHRISTIAN.purchases2025, `Christian debe tener ${CHRISTIAN.purchases2025} compras en 2025 (tiene ${christian.y2025}).`);
  check(christian.total === CHRISTIAN.purchases2025 + 499, `Christian no debe tener compras fuera de 2025-2026 (total ${christian.total}).`);

  const customers = await one(`SELECT count(*)::int AS n, count(DISTINCT dni)::int AS dnis,
      count(*) FILTER (WHERE dni ~ '^[0-9]{8}$')::int AS valid, count(*) FILTER (WHERE fecha_nacimiento IS NULL)::int AS without_birth
    FROM public.cliente WHERE id_lote_demo = $1`);
  check(customers.n === 50 && customers.dnis === 50 && customers.valid === 50, `50 clientes DEMO con DNI únicos de 8 dígitos (n=${customers.n}, únicos=${customers.dnis}, válidos=${customers.valid}).`);
  check(customers.without_birth === 0, 'Todos los clientes DEMO tienen fecha de nacimiento (no requieren Scrall).');
  const counts = (await db.query(`SELECT count(v.id_venta)::int AS n FROM public.cliente c LEFT JOIN public.venta v ON v.id_cliente = c.id_cliente
    WHERE c.id_lote_demo = $1 GROUP BY c.id_cliente`, [batch.id])).rows.map((row) => row.n);
  check(new Set(counts).size >= 30, `Cantidades de compra variadas (${new Set(counts).size} valores distintos).`);
  const bothYears = await one(`SELECT count(*)::int AS n FROM (SELECT c.id_cliente FROM public.cliente c JOIN public.venta v ON v.id_cliente = c.id_cliente
      WHERE c.id_lote_demo = $1 AND v.estado = 'PAGADA' GROUP BY c.id_cliente
      HAVING bool_or(v.fecha_hora < TIMESTAMP '2026-01-01 05:00:00') AND bool_or(v.fecha_hora >= TIMESTAMP '2026-01-01 05:00:00')) t`);
  check(bothYears.n === 50, `Los 50 clientes DEMO deben tener compras en 2025 y en 2026 (tienen ${bothYears.n}).`);

  const totals = await one(`SELECT count(*)::int AS n, min(total) AS min, max(total) AS max,
      count(*) FILTER (WHERE estado <> 'PAGADA')::int AS not_paid
    FROM public.venta WHERE id_lote_demo = $1`);
  check(Number(totals.min) >= MIN_TOTAL_CENTS / 100 && Number(totals.max) <= MAX_TOTAL_CENTS / 100, `Importes entre S/ 5 y S/ 1 000 (min ${totals.min}, max ${totals.max}).`);
  check(totals.not_paid === 0, 'Todas las ventas DEMO están PAGADAS.');

  const incoherent = await one(`SELECT
      (SELECT count(*) FROM public.venta v WHERE v.id_lote_demo = $1 AND v.total <> (SELECT COALESCE(sum(d.subtotal), 0) FROM public.detalle_venta d WHERE d.id_venta = v.id_venta))::int AS detail,
      (SELECT count(*) FROM public.detalle_venta d JOIN public.venta v ON v.id_venta = d.id_venta WHERE v.id_lote_demo = $1 AND d.subtotal <> d.cantidad * d.precio_unitario)::int AS line,
      (SELECT count(*) FROM public.venta v WHERE v.id_lote_demo = $1 AND v.total <> (SELECT COALESCE(sum(p.monto), 0) FROM public.pago p WHERE p.id_venta = v.id_venta AND p.estado = 'APROBADO'))::int AS payment,
      (SELECT count(*) FROM public.venta v WHERE v.id_lote_demo = $1 AND (SELECT count(*) FROM public.comprobante c WHERE c.id_venta = v.id_venta AND c.monto_total = v.total) <> 1)::int AS receipt,
      (SELECT count(*) FROM public.pago p JOIN public.venta v ON v.id_venta = p.id_venta WHERE v.id_lote_demo = $1 AND p.metodo_pago = 'EFECTIVO' AND p.monto_recibido < p.monto)::int AS change`);
  check(incoherent.detail === 0, `Total = suma de líneas (${incoherent.detail} incoherentes).`);
  check(incoherent.line === 0, `Subtotal = cantidad x precio (${incoherent.line} incoherentes).`);
  check(incoherent.payment === 0, `Pagos aprobados = total (${incoherent.payment} incoherentes).`);
  check(incoherent.receipt === 0, `Un comprobante por venta con su importe (${incoherent.receipt} incoherentes).`);
  check(incoherent.change === 0, 'Efectivo recibido >= monto.');

  const stock = await one(`SELECT count(*)::int AS bad FROM public.producto p JOIN public.inventario i ON i.id_producto = p.id_producto
    WHERE p.id_lote_demo = $1 AND i.stock_actual <> (
      SELECT COALESCE(sum(CASE WHEN m.tipo_movimiento = 'INGRESO' THEN m.cantidad ELSE -m.cantidad END), 0)
      FROM public.movimiento_inventario m WHERE m.id_producto = p.id_producto)`);
  check(stock.bad === 0, `Stock final = ingresos - salidas (${stock.bad} productos incoherentes).`);
  const salidas = await one(`SELECT
      (SELECT COALESCE(sum(m.cantidad), 0) FROM public.movimiento_inventario m WHERE m.id_lote_demo = $1 AND m.tipo_movimiento = 'SALIDA_VENTA')::bigint AS moved,
      (SELECT COALESCE(sum(d.cantidad), 0) FROM public.detalle_venta d JOIN public.venta v ON v.id_venta = d.id_venta WHERE v.id_lote_demo = $1)::bigint AS sold`);
  check(Number(salidas.moved) === Number(salidas.sold), `Salidas por venta = unidades vendidas (${salidas.moved} vs ${salidas.sold}).`);
  const negative = await one(`SELECT count(*)::int AS n FROM (
      SELECT sum(CASE WHEN m.tipo_movimiento = 'INGRESO' THEN m.cantidad ELSE -m.cantidad END)
        OVER (PARTITION BY m.id_producto ORDER BY m.fecha, m.id_movimiento) AS running
      FROM public.movimiento_inventario m WHERE m.id_lote_demo = $1) s WHERE running < 0`);
  check(negative.n === 0, `El stock nunca es negativo en la historia (${negative.n} puntos negativos).`);

  const shifts = await one(`SELECT count(*)::int AS n,
      count(*) FILTER (WHERE cc.monto_esperado <> cc.monto_inicial + COALESCE((SELECT sum(p.monto) FROM public.pago p JOIN public.venta v ON v.id_venta = p.id_venta
        WHERE v.id_caja = cc.id_caja AND v.id_usuario = cc.id_usuario AND v.fecha_hora >= cc.fecha_apertura AND v.fecha_hora <= cc.fecha_cierre
          AND p.estado = 'APROBADO' AND p.metodo_pago = 'EFECTIVO'), 0))::int AS bad_expected,
      count(*) FILTER (WHERE cc.diferencia <> cc.monto_final - cc.monto_esperado)::int AS bad_difference,
      count(*) FILTER (WHERE cc.estado <> 'CERRADA')::int AS open
    FROM public.cierre_caja cc WHERE cc.id_lote_demo = $1`);
  check(shifts.bad_expected === 0 && shifts.bad_difference === 0 && shifts.open === 0, `Turnos DEMO cerrados y cuadrados (${JSON.stringify(shifts)}).`);
  const outside = await one(`SELECT count(*)::int AS n FROM public.venta v WHERE v.id_lote_demo = $1 AND NOT EXISTS (
      SELECT 1 FROM public.cierre_caja cc WHERE cc.id_lote_demo = $1 AND cc.id_caja = v.id_caja AND cc.id_usuario = v.id_usuario
        AND v.fecha_hora >= cc.fecha_apertura AND v.fecha_hora <= cc.fecha_cierre)`);
  check(outside.n === 0, `Cada venta DEMO cae dentro de un turno DEMO (${outside.n} fuera).`);

  const isolation = await one(`SELECT
      (SELECT count(*) FROM public.venta v JOIN public.caja c ON c.id_caja = v.id_caja WHERE v.id_lote_demo = $1 AND c.id_lote_demo IS DISTINCT FROM $1)::int AS cash,
      (SELECT count(*) FROM public.venta v JOIN public.usuario u ON u.id_usuario = v.id_usuario WHERE v.id_lote_demo = $1 AND u.id_lote_demo IS DISTINCT FROM $1)::int AS users,
      (SELECT count(*) FROM public.venta v JOIN public.cliente c ON c.id_cliente = v.id_cliente WHERE v.id_lote_demo = $1 AND c.id_lote_demo IS DISTINCT FROM $1)::int AS customers,
      (SELECT count(*) FROM public.detalle_venta d JOIN public.venta v ON v.id_venta = d.id_venta JOIN public.producto p ON p.id_producto = d.id_producto
        WHERE v.id_lote_demo = $1 AND p.id_lote_demo IS DISTINCT FROM $1)::int AS products,
      (SELECT count(*) FROM public.movimiento_inventario m JOIN public.producto p ON p.id_producto = m.id_producto WHERE m.id_lote_demo = $1 AND p.id_lote_demo IS DISTINCT FROM $1)::int AS movements,
      (SELECT count(*) FROM public.producto WHERE id_lote_demo = $1 AND estado <> 'INACTIVO')::int AS sellable,
      (SELECT count(*) FROM public.usuario WHERE id_lote_demo = $1 AND (estado <> 'INACTIVO' OR auth_user_id IS NOT NULL))::int AS login`);
  check(Object.values(isolation).every((n) => n === 0), `Ventas DEMO solo usan caja, usuario, clientes y productos DEMO; productos y usuario DEMO sin uso operativo (${JSON.stringify(isolation)}).`);
  const range = await one(`SELECT min(fecha_hora) AS first, max(fecha_hora) AS last FROM public.venta WHERE id_lote_demo = $1`);
  check(range.first && new Date(range.first) >= new Date(`${DEMO_START}T05:00:00Z`), 'Ventas DEMO desde 2025-01-01 (hora de Lima).');
  return { failures, christian, customers, totals: { sales: totals.n, min: Number(totals.min), max: Number(totals.max) }, shifts, range };
}
