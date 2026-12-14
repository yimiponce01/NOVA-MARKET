import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { report } from '../../src/services/admin.service.js';
import { businessDate } from '../../src/utils/business-time.js';

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');

const connection = new URL(databaseUrl);
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');
assert.equal(decodeURIComponent(connection.username), 'nova_market_test_user', 'Refusing to use a non-test database user.');

const pool = new Pool({ connectionString: databaseUrl, max: 1 });
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const migrationsDir = path.join(backendRoot, 'database', 'migrations');
// Día comercial de Lima: los TIMESTAMP se leen como UTC y las DATE como texto.
const dateKey = (value) => value instanceof Date ? businessDate(value) : String(value).slice(0, 10);
// Las fixtures se escriben como hora de Lima y se guardan como hora UTC, igual que NOW() en una sesión UTC.
const limaToUtc = (local) => new Date(Date.parse(`${local.replace(' ', 'T')}Z`) + 5 * 3600_000)
  .toISOString().slice(0, 19).replace('T', ' ');

async function applyMigrations() {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migration (
    nombre VARCHAR(160) PRIMARY KEY,
    aplicado_en TIMESTAMP NOT NULL DEFAULT NOW()
  )`);

  // This isolated PostgreSQL service does not run Supabase Auth, so migration 003
  // is intentionally excluded. The other migrations run against this disposable test database.
  const files = [
    '001_initial_schema.sql',
    '002_support_functions.sql',
    '004_sales_payment_idempotency.sql',
    '005_sale_creation_idempotency.sql',
    '006_customer_birthdays.sql',
    '007_local_auth_profile_link.sql',
    '008_api_privileges_hardening.sql',
    '009_performance_indexes.sql',
    // 010 crea el esquema de lotes que usan el generador y los clientes; 011 es el índice de fidelización.
    '010_demo_data_batches.sql',
    '011_customer_loyalty_index.sql',
    // 012 registra los hitos de fidelidad ya celebrados (identificación en el POS).
    '012_customer_loyalty_milestones.sql',
  ];
  for (const name of files) {
    const exists = await pool.query('SELECT 1 FROM schema_migration WHERE nombre=$1', [name]);
    if (exists.rowCount) continue;
    const sql = await fs.readFile(path.join(migrationsDir, name), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migration(nombre) VALUES ($1)', [name]);
      await client.query('COMMIT');
      console.log(`Migration applied: ${name}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

async function seedReportFixtures(client) {
  const roleId = (await client.query(
    `INSERT INTO rol(nombre,descripcion) VALUES ('RPT_TEST_ROLE','Fictional PostgreSQL report fixture') RETURNING id_rol`,
  )).rows[0].id_rol;
  const userId = (await client.query(
    `INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash)
     VALUES ($1,'Reporte','Prueba','rpt_test_user','not-used-for-login') RETURNING id_usuario`,
    [roleId],
  )).rows[0].id_usuario;

  const cashIds = {};
  for (const [key, code] of [['before', 'RPT-C01'], ['main', 'RPT-C02'], ['middle', 'RPT-C03'], ['end', 'RPT-C04'], ['after', 'RPT-C05']]) {
    cashIds[key] = (await client.query(
      'INSERT INTO caja(codigo,descripcion) VALUES ($1,$2) RETURNING id_caja',
      [code, `Fictional report test ${key} register`],
    )).rows[0].id_caja;
  }

  const categoryIds = {};
  for (const [key, name] of [['A', 'RPT Categoría A'], ['B', 'RPT Categoría B']]) {
    categoryIds[key] = (await client.query(
      'INSERT INTO categoria(nombre,descripcion) VALUES ($1,$2) RETURNING id_categoria',
      [name, 'Categoría ficticia para pruebas de reportes'],
    )).rows[0].id_categoria;
  }

  const productIds = {};
  for (const product of [
    { key: 'A', code: 'RPT-TEST-A', name: 'RPT Arroz', category: 'A', price: 10, stock: 7, minimum: 2 },
    { key: 'B', code: 'RPT-TEST-B', name: 'RPT Agua', category: 'B', price: 5, stock: 0, minimum: 5 },
    { key: 'C', code: 'RPT-TEST-C', name: 'RPT Sin ventas', category: 'A', price: 7.5, stock: 9, minimum: 3 },
  ]) {
    const productId = (await client.query(
      `INSERT INTO producto(id_categoria,codigo_barra,nombre,precio_venta,stock_minimo)
       VALUES ($1,$2,$3,$4,$5) RETURNING id_producto`,
      [categoryIds[product.category], product.code, product.name, product.price, product.minimum],
    )).rows[0].id_producto;
    productIds[product.key] = productId;
    await client.query(
      'INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES ($1,$2,$3)',
      [productId, product.stock, product.minimum],
    );
  }

  const closureFixtures = [
    ['before', '2026-05-09 08:00:00', '2026-05-09 22:00:00'],
    ['main', '2026-05-10 00:00:00', '2026-05-13 00:00:00'],
    ['middle', '2026-05-11 09:00:00', '2026-05-11 18:00:00'],
    ['end', '2026-05-12 23:59:59', '2026-05-13 00:00:00'],
    ['after', '2026-05-13 00:00:00', '2026-05-13 12:00:00'],
  ];
  for (const [key, openedAt, closedAt] of closureFixtures) {
    await client.query(
      `INSERT INTO cierre_caja(id_caja,id_usuario,fecha_apertura,fecha_cierre,monto_inicial,estado)
       VALUES ($1,$2,$3,$4,0,'CERRADA')`,
      [cashIds[key], userId, limaToUtc(openedAt), limaToUtc(closedAt)],
    );
  }

  async function addSale({ date, total, status = 'PAGADA', items, method, cashRegisterId = cashIds.main }) {
    const saleId = (await client.query(
      `INSERT INTO venta(id_usuario,id_caja,fecha_hora,total,estado)
       VALUES ($1,$2,$3,$4,$5) RETURNING id_venta`,
      [userId, cashRegisterId, limaToUtc(date), total, status],
    )).rows[0].id_venta;
    for (const [productKey, quantity, subtotal] of items) {
      await client.query(
        `INSERT INTO detalle_venta(id_venta,id_producto,cantidad,precio_unitario,subtotal)
         VALUES ($1,$2,$3,$4,$5)`,
        [saleId, productIds[productKey], quantity, subtotal / quantity, subtotal],
      );
    }
    if (method) {
      await client.query(
        `INSERT INTO pago(id_venta,monto,monto_recibido,metodo_pago,estado)
         VALUES ($1,$2,$3,$4,'APROBADO')`,
        [saleId, total, method === 'EFECTIVO' ? total : null, method],
      );
    }
    return saleId;
  }

  await addSale({ date: '2026-05-09 23:59:59', total: 20, items: [['A', 2, 20]], method: 'EFECTIVO', cashRegisterId: cashIds.before });
  await addSale({ date: '2026-05-10 00:00:00', total: 10, items: [['A', 1, 10]], method: 'EFECTIVO' });
  await addSale({ date: '2026-05-11 12:30:00', total: 25, items: [['A', 2, 20], ['B', 1, 5]], method: 'TARJETA' });
  await addSale({ date: '2026-05-12 00:00:00', total: 30, items: [['A', 3, 30]], method: 'YAPE' });
  await addSale({ date: '2026-05-12 23:59:59', total: 40, items: [['A', 4, 40]], method: 'PLIN' });
  await addSale({ date: '2026-05-13 00:00:00', total: 50, items: [['A', 5, 50]], method: 'EFECTIVO' });
  await addSale({ date: '2026-05-11 13:00:00', total: 600, status: 'EN_PROCESO', items: [['A', 10, 100], ['B', 100, 500]] });

  return { userId, productIds, cashIds };
}

async function verifyReports() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const fixture = await seedReportFixtures(client);
    const queryExecutor = client.query.bind(client);
    const filters = { from: '2026-05-10', to: '2026-05-12' };

    const sales = await report('ventas', filters, fixture.userId, queryExecutor);
    assert.deepEqual(sales.rows.map((row) => dateKey(row.date)), ['2026-05-10', '2026-05-11', '2026-05-12']);
    assert.deepEqual(sales.rows.map((row) => Number(row.transactions)), [1, 1, 2]);
    assert.deepEqual(sales.rows.map((row) => Number(row.units)), [1, 3, 7]);
    assert.deepEqual(sales.rows.map((row) => Number(row.total)), [10, 25, 70]);
    console.log('SALES:', JSON.stringify(sales.rows));

    const products = await report('productos', {}, fixture.userId, queryExecutor);
    const productA = products.rows.find((row) => row.id === fixture.productIds.A);
    const productB = products.rows.find((row) => row.id === fixture.productIds.B);
    const productC = products.rows.find((row) => row.id === fixture.productIds.C);
    assert.deepEqual([Number(productA.units), Number(productA.total)], [17, 170]);
    assert.deepEqual([Number(productB.units), Number(productB.total)], [1, 5]);
    assert.deepEqual([Number(productC.units), Number(productC.total)], [0, 0]);
    assert.deepEqual(products.rows.map((row) => Number(row.units)), [...products.rows.map((row) => Number(row.units))].sort((a, b) => b - a));
    console.log('PRODUCTS:', JSON.stringify(products.rows));

    const inventory = await report('inventario', {}, fixture.userId, queryExecutor);
    const stockA = inventory.rows.find((row) => row.product === 'RPT Arroz');
    const stockB = inventory.rows.find((row) => row.product === 'RPT Agua');
    const stockC = inventory.rows.find((row) => row.product === 'RPT Sin ventas');
    assert.deepEqual([Number(stockA.stock), Number(stockA.minimumStock), Number(stockA.value)], [7, 2, 70]);
    assert.deepEqual([Number(stockB.stock), Number(stockB.minimumStock), Number(stockB.value)], [0, 5, 0]);
    assert.deepEqual([Number(stockC.stock), Number(stockC.minimumStock), Number(stockC.value)], [9, 3, 67.5]);
    console.log('INVENTORY:', JSON.stringify(inventory.rows));

    const cash = await report('caja', filters, fixture.userId, queryExecutor);
    assert.equal(cash.rows.length, 3);
    assert.deepEqual(cash.rows.map((row) => dateKey(row.openedAt)), ['2026-05-12', '2026-05-11', '2026-05-10']);
    const mainShift = cash.rows.find((row) => row.cashRegister === 'RPT-C02');
    assert.deepEqual(
      [Number(mainShift.cashPayments), Number(mainShift.cardPayments), Number(mainShift.yapePayments), Number(mainShift.plinPayments)],
      [60, 25, 30, 40],
    );
    console.log('CASH:', JSON.stringify(cash.rows));

    const history = await client.query(
      `SELECT id_usuario,nombre,tipo,descripcion,fecha_generacion
       FROM reporte ORDER BY id_reporte`,
    );
    assert.equal(history.rowCount, 4);
    assert.ok(history.rows.every((row) => row.id_usuario === fixture.userId));
    assert.deepEqual(history.rows.map((row) => [row.nombre, row.tipo, row.descripcion]), [
      ['Reporte de ventas', 'VENTAS', 'Registros generados: 3'],
      ['Reporte de productos', 'PRODUCTOS', 'Registros generados: 3'],
      ['Reporte de inventario', 'INVENTARIO', 'Registros generados: 3'],
      ['Reporte de caja', 'CAJA', 'Registros generados: 3'],
    ]);
    assert.ok(history.rows.every((row) => row.fecha_generacion != null));
    const historyDateDefault = await client.query(`SELECT pg_get_expr(d.adbin,d.adrelid) AS expression
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
      WHERE n.nspname='public' AND c.relname='reporte' AND a.attname='fecha_generacion'`);
    assert.match(historyDateDefault.rows[0].expression.toLowerCase(), /now\(\)/);
    console.log('HISTORY:', JSON.stringify(history.rows));

    const countBeforeUnknown = history.rowCount;
    await assert.rejects(
      report('desconocido', {}, fixture.userId, queryExecutor),
      (error) => error.status === 404 && error.code === 'REPORT_NOT_FOUND',
    );
    assert.equal((await client.query('SELECT id_reporte FROM reporte')).rowCount, countBeforeUnknown);

    await client.query('SAVEPOINT generation_query_failure');
    await client.query('ALTER TABLE venta RENAME TO rpt_fixture_venta_hidden');
    await assert.rejects(report('ventas', filters, fixture.userId, queryExecutor), (error) => error.code === '42P01');
    await client.query('ROLLBACK TO SAVEPOINT generation_query_failure');
    assert.equal((await client.query('SELECT id_reporte FROM reporte')).rowCount, countBeforeUnknown);

    await client.query('SAVEPOINT history_insert_failure');
    await client.query(`CREATE FUNCTION public.rpt_test_reject_history() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'intentional isolated test failure'; END; $$`);
    await client.query(`CREATE TRIGGER rpt_test_reject_history BEFORE INSERT ON reporte
      FOR EACH ROW EXECUTE FUNCTION public.rpt_test_reject_history()`);
    await assert.rejects(report('inventario', {}, fixture.userId, queryExecutor), (error) => error.code === 'P0001');
    await client.query('ROLLBACK TO SAVEPOINT history_insert_failure');
    assert.equal((await client.query('SELECT id_reporte FROM reporte')).rowCount, countBeforeUnknown);
    console.log('HISTORY FAILURE CASES: unknown=REPORT_NOT_FOUND/no insert; query=42P01/no insert; history insert=P0001/propagated/no successful record');
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

try {
  await applyMigrations();
  const identity = (await pool.query(`SELECT current_database() AS database,current_user AS username,
    inet_server_addr()::text AS server_address,current_setting('TimeZone') AS timezone`)).rows[0];
  assert.equal(identity.database, 'nova_market_test');
  assert.equal(identity.username, 'nova_market_test_user');
  console.log('ISOLATED DATABASE:', JSON.stringify({ ...identity, clientHost: connection.hostname, clientPort: connection.port }));
  await verifyReports();
  const rollbackCheck = (await pool.query(`SELECT
    (SELECT count(*)::int FROM usuario WHERE usuario='rpt_test_user') AS fixture_users,
    (SELECT count(*)::int FROM producto WHERE codigo_barra LIKE 'RPT-TEST-%') AS fixture_products,
    (SELECT count(*)::int FROM caja WHERE codigo LIKE 'RPT-C%') AS fixture_registers,
    (SELECT count(*)::int FROM reporte WHERE nombre LIKE 'Reporte de %') AS fixture_history`)).rows[0];
  assert.deepEqual(Object.values(rollbackCheck), [0, 0, 0, 0]);
  console.log('ROLLBACK CHECK:', JSON.stringify(rollbackCheck));
  console.log('PASS: all real PostgreSQL report and history checks passed. Fixture transaction rolled back.');
} finally {
  await pool.end();
}
