import assert from 'node:assert/strict';
import path from 'node:path';
import pg from 'pg';

// Valida en PostgreSQL 16 aislado (127.0.0.1:55432) la semántica temporal H2 y
// el manejo del pool H3. Todas las fixtures se crean en una transacción que se
// deshace; los clientes temporales solo usan tablas TEMP.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');
const connection = new URL(databaseUrl);
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');
assert.equal(decodeURIComponent(connection.username), 'nova_market_test_user', 'Refusing to use a non-test database user.');

// Evita cargar backend/.env (comercial): la app solo verá esta base aislada.
process.env.DOTENV_CONFIG_PATH = path.join(process.cwd(), '.env.validate-business-time-missing');
const database = await import('../../src/config/database.js');
const { dashboardSummary, listAudit, report } = await import('../../src/services/admin.service.js');
const { getShiftSummary, listClosures } = await import('../../src/services/cash.service.js');
const { listLots, listMovements } = await import('../../src/services/inventory.service.js');
const { businessDate, businessMonthRange } = await import('../../src/utils/business-time.js');

const limaToUtc = (local) => new Date(Date.parse(`${local.replace(' ', 'T')}Z`) + 5 * 3600_000)
  .toISOString().slice(0, 19).replace('T', ' ');
const quietLogger = { messages: [], error(message) { this.messages.push(message); } };

// Servidor con zona por defecto distinta de UTC: el pool debe fijar UTC por sesión.
const pool = database.attachPoolHandlers(
  new pg.Pool({ connectionString: databaseUrl, max: 1, options: '-c TimeZone=America/Lima', onConnect: database.pinSessionTimeZone }),
  quietLogger,
);

async function seed(client) {
  const roleId = (await client.query(`INSERT INTO rol(nombre,descripcion) VALUES ('BT_TEST_ROLE','Fixture') RETURNING id_rol`)).rows[0].id_rol;
  const userId = (await client.query(`INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash)
    VALUES ($1,'Hora','Lima','bt_test_user','not-used') RETURNING id_usuario`, [roleId])).rows[0].id_usuario;
  const cashId = (await client.query(`INSERT INTO caja(codigo,descripcion) VALUES ('BT-C01','Fixture') RETURNING id_caja`)).rows[0].id_caja;
  const categoryId = (await client.query(`INSERT INTO categoria(nombre,descripcion) VALUES ('BT Categoría','Fixture') RETURNING id_categoria`)).rows[0].id_categoria;
  const productId = (await client.query(`INSERT INTO producto(id_categoria,codigo_barra,nombre,precio_venta,stock_minimo)
    VALUES ($1,'BT-TEST-A','BT Producto',10,1) RETURNING id_producto`, [categoryId])).rows[0].id_producto;
  await client.query('INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES ($1,100,1)', [productId]);
  // La base aislada puede tener ventas de otras validaciones: se filtra por esta caja.
  async function sale(localTime, total, method = 'EFECTIVO') {
    const saleId = (await client.query(`INSERT INTO venta(id_usuario,id_caja,fecha_hora,total,estado)
      VALUES ($1,$2,$3,$4,'PAGADA') RETURNING id_venta`, [userId, cashId, limaToUtc(localTime), total])).rows[0].id_venta;
    await client.query(`INSERT INTO detalle_venta(id_venta,id_producto,cantidad,precio_unitario,subtotal) VALUES ($1,$2,1,$3,$3)`, [saleId, productId, total]);
    await client.query(`INSERT INTO pago(id_venta,monto,monto_recibido,metodo_pago,estado) VALUES ($1,$2,$2,$3,'APROBADO')`, [saleId, total, method]);
    return saleId;
  }
  return { userId, cashId, productId, sale };
}

async function verifyDates(client) {
  const session = (await client.query(`SELECT current_setting('TimeZone') AS tz`)).rows[0];
  assert.equal(session.tz, 'UTC', 'el pool fija la sesión en UTC aunque el servidor use otra zona');

  const fx = await seed(client);
  // Un solo cliente: las consultas en paralelo de los servicios se encadenan.
  let chain = Promise.resolve();
  const executor = (sql, params) => {
    const run = chain.then(() => client.query(sql, params));
    chain = run.catch(() => {});
    return run;
  };
  database.setPool({ query: executor });

  // Ventas alrededor de la medianoche de Lima y del cambio de mes.
  await fx.sale('2026-11-30 23:30:00', 1); // noviembre en Lima, 01/12 04:30 UTC
  await fx.sale('2026-12-01 00:10:00', 2);
  await fx.sale('2026-12-12 23:59:59', 4); // día anterior
  await fx.sale('2026-12-13 00:00:00', 8); // inicio del día
  await fx.sale('2026-12-13 19:28:00', 16); // 14/12 00:28 UTC: sigue siendo 13/12 en Lima
  await fx.sale('2026-12-13 23:59:59', 32); // fin del día
  await fx.sale('2026-12-14 00:00:00', 64); // día siguiente

  const scoped = async (filters) => (await report('ventas', filters, fx.userId, async (sql, params) => {
    // Restringe el reporte a la caja de la fixture sin alterar el SQL de la estrategia.
    const isolated = sql.replaceAll(`v.estado='PAGADA'`, `v.estado='PAGADA' AND v.id_caja=${Number(fx.cashId)}`);
    return executor(isolated, params);
  })).rows;

  const day = await scoped({ from: '2026-12-13', to: '2026-12-13' });
  assert.deepEqual(day.map((row) => [row.date, row.transactions, Number(row.total)]), [['2026-12-13', 3, 56]]);
  console.log('DAILY 13/12:', JSON.stringify(day));

  const week = await scoped({ from: '2026-12-12', to: '2026-12-14' });
  assert.deepEqual(week.map((row) => [row.date, Number(row.total)]), [['2026-12-12', 4], ['2026-12-13', 56], ['2026-12-14', 64]]);

  const november = await scoped(businessMonthRange('2026-11-15'));
  assert.deepEqual(november.map((row) => [row.date, Number(row.total)]), [['2026-11-30', 1]]);
  const december = await scoped(businessMonthRange('2026-12-01'));
  assert.equal(december.reduce((sum, row) => sum + Number(row.total), 0), 2 + 4 + 8 + 16 + 32 + 64);
  console.log('MONTHLY: noviembre=', JSON.stringify(november), 'diciembre total=', 126);

  // Panel: a las 22:00 del 13/12 en Lima (03:00 UTC del 14/12) "hoy" es el 13/12.
  await client.query(`SAVEPOINT bt_dashboard`);
  await client.query(`UPDATE venta SET estado='ANULADA' WHERE estado='PAGADA' AND id_caja<>$1`, [fx.cashId]);
  const dashboard = await dashboardSummary({ now: new Date('2026-12-14T03:00:00Z') });
  assert.equal(dashboard.transactions, 3);
  assert.equal(dashboard.salesToday, 56);
  assert.deepEqual(dashboard.salesByHour.map((row) => [row.hour, row.total]), [[0, 8], [19, 16], [23, 32]]);
  await client.query(`ROLLBACK TO SAVEPOINT bt_dashboard`);
  console.log('DASHBOARD 13/12 22:00 Lima:', JSON.stringify({ transactions: dashboard.transactions, salesToday: dashboard.salesToday, salesByHour: dashboard.salesByHour }));

  // NOW() en sesión UTC + lectura como UTC = instante real.
  const nowRow = (await client.query(`INSERT INTO auditoria(id_usuario,accion,descripcion) VALUES ($1,'BT_NOW','fixture') RETURNING fecha_hora`, [fx.userId])).rows[0];
  assert.ok(Math.abs(nowRow.fecha_hora.getTime() - Date.now()) < 120_000, `NOW() leído como instante real (${nowRow.fecha_hora.toISOString()})`);
  assert.equal(businessDate(nowRow.fecha_hora), businessDate(new Date()));

  // Auditoría, cierres y movimientos: filtros por día comercial.
  for (const [action, local] of [['BT_AUD_IN', '2026-12-13 23:30:00'], ['BT_AUD_OUT', '2026-12-14 00:30:00']]) {
    await client.query(`INSERT INTO auditoria(id_usuario,accion,descripcion,fecha_hora) VALUES ($1,$2,'fixture',$3)`, [fx.userId, action, limaToUtc(local)]);
  }
  // BT_NOW también es del 13/12 si la validación corre hoy: se comparan solo las fixtures fechadas.
  const audit = (await listAudit({ userId: fx.userId, from: '2026-12-13', to: '2026-12-13' }))
    .map((row) => row.action).filter((action) => action.startsWith('BT_AUD'));
  assert.deepEqual(audit, ['BT_AUD_IN']);

  const closures = [];
  for (const [opened, closed] of [['2026-12-13 08:00:00', '2026-12-13 23:30:00'], ['2026-12-13 20:00:00', '2026-12-14 00:30:00']]) {
    closures.push((await client.query(`INSERT INTO cierre_caja(id_caja,id_usuario,fecha_apertura,fecha_cierre,monto_inicial,estado)
      VALUES ($1,$2,$3,$4,0,'CERRADA') RETURNING id_cierre`, [fx.cashId, fx.userId, limaToUtc(opened), limaToUtc(closed)])).rows[0].id_cierre);
  }
  const closed = (await listClosures({ from: '2026-12-13', to: '2026-12-13' })).filter((row) => row.cashRegister === 'BT-C01');
  assert.deepEqual(closed.map((row) => row.id), [closures[0]]);
  assert.equal(closed[0].closedAt.toISOString(), '2026-12-14T04:30:00.000Z', 'cierre 23:30 Lima = 04:30 UTC');

  for (const local of ['2026-12-13 00:05:00', '2026-12-12 23:55:00']) {
    await client.query(`INSERT INTO movimiento_inventario(id_producto,id_usuario,tipo_movimiento,cantidad,motivo,fecha)
      VALUES ($1,$2,'INGRESO',1,'fixture',$3)`, [fx.productId, fx.userId, limaToUtc(local)]);
  }
  const movements = await listMovements({ productId: fx.productId, from: '2026-12-13', to: '2026-12-13' });
  assert.equal(movements.length, 1);
  assert.equal(movements[0].date.toISOString(), '2026-12-13T05:05:00.000Z');

  // Turno de caja: fechas leídas y reenviadas como parámetro conservan su valor.
  // Turno 13/12 00:00 → 19:28 Lima: incluye la venta de 19:28:00 exacta, excluye las de 23:59:59 y siguientes.
  const shiftId = (await client.query(`INSERT INTO cierre_caja(id_caja,id_usuario,fecha_apertura,fecha_cierre,monto_inicial,estado)
    VALUES ($1,$2,$3,$4,10,'CERRADA') RETURNING id_cierre`, [fx.cashId, fx.userId, limaToUtc('2026-12-13 00:00:00'), limaToUtc('2026-12-13 19:28:00')])).rows[0].id_cierre;
  const summary = await getShiftSummary(shiftId, { query: executor });
  assert.equal(summary.payments.EFECTIVO, 8 + 16);
  assert.equal(summary.expectedCash, 10 + 24);
  assert.equal(summary.openedAt.toISOString(), '2026-12-13T05:00:00.000Z');
  console.log('SHIFT ROUND TRIP:', JSON.stringify({ openedAt: summary.openedAt, closedAt: summary.closedAt, payments: summary.payments }));

  // Lotes: horizonte desde el día de Lima; DATE se devuelve como texto.
  await client.query(`INSERT INTO configuracion(clave,valor,descripcion) VALUES ('DIAS_ALERTA_VENCIMIENTO','30','fixture')
    ON CONFLICT (clave) DO UPDATE SET valor='30'`);
  for (const [number, expiration] of [['BT-L1', '2027-01-12'], ['BT-L2', '2027-01-13']]) {
    await client.query(`INSERT INTO lote(id_producto,numero_lote,fecha_vencimiento,cantidad) VALUES ($1,$2,$3,1)`, [fx.productId, number, expiration]);
  }
  const lots = (await listLots({ upcoming: true, now: new Date('2026-12-14T03:00:00Z') })).filter((row) => row.productId === fx.productId);
  assert.deepEqual(lots.map((row) => [row.number, row.expirationDate]), [['BT-L1', '2027-01-12']]);
  console.log('LOTS (13/12 Lima + 30 días):', JSON.stringify(lots.map((row) => [row.number, row.expirationDate])));
}

async function verifyPool() {
  database.setPool(pool);
  // ROLLBACK real: el error original se conserva y la tabla temporal desaparece.
  const original = new Error('regla de negocio');
  await assert.rejects(database.transaction(async (db) => {
    await db.query('CREATE TEMP TABLE bt_tx_check(x int)');
    throw original;
  }, { logger: quietLogger }), (error) => error === original);
  assert.equal((await database.query(`SELECT to_regclass('pg_temp.bt_tx_check') IS NULL AS gone`)).rows[0].gone, true);

  // Conexión cerrada por el servidor dentro de una transacción.
  const terminated = await database.transaction(async (db) => db.query('SELECT pg_terminate_backend(pg_backend_pid())'), { logger: quietLogger })
    .then(() => null, (error) => error);
  assert.ok(terminated && database.isConnectionError(terminated), `error de conexión conservado (${terminated?.code})`);
  const afterTermination = await database.query(`SELECT current_setting('TimeZone') AS tz`);
  assert.equal(afterTermination.rows[0].tz, 'UTC', 'el pool abre una conexión nueva y válida');

  // Conexión inactiva terminada desde fuera: el pool emite 'error' y el proceso sigue.
  const pid = (await database.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const killer = new pg.Client({ connectionString: databaseUrl });
  await killer.connect();
  try {
    await killer.query('SELECT pg_terminate_backend($1)', [pid]);
  } finally {
    await killer.end();
  }
  for (let attempt = 0; attempt < 50 && !quietLogger.messages.some((m) => m.includes('inactiva')); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(quietLogger.messages.some((m) => m.includes('Conexión inactiva descartada')), 'error de cliente inactivo registrado');
  assert.ok(!quietLogger.messages.some((m) => m.includes(connection.password)), 'sin credenciales en logs');
  assert.equal((await database.query('SELECT 1 AS ok')).rows[0].ok, 1);
  console.log('POOL: ROLLBACK conserva error; conexión terminada descartada; error de cliente inactivo manejado.');
}

try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await verifyDates(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  const leftovers = (await pool.query(`SELECT
    (SELECT count(*)::int FROM usuario WHERE usuario='bt_test_user') AS users,
    (SELECT count(*)::int FROM caja WHERE codigo='BT-C01') AS registers,
    (SELECT count(*)::int FROM producto WHERE codigo_barra='BT-TEST-A') AS products`)).rows[0];
  assert.deepEqual(Object.values(leftovers), [0, 0, 0]);
  await verifyPool();
  console.log('PASS: business time and pool checks on isolated PostgreSQL. Fixtures rolled back:', JSON.stringify(leftovers));
} finally {
  database.setPool(undefined);
  await pool.end();
}
