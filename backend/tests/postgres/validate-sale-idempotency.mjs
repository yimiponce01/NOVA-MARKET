import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import request from 'supertest';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');

const connection = new URL(databaseUrl);
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');
assert.equal(decodeURIComponent(connection.username), 'nova_market_test_user', 'Refusing to use a non-test database user.');

const testSecret = `${randomUUID()}-${randomUUID()}-${randomUUID()}`;
process.env.DOTENV_CONFIG_PATH = path.join(os.tmpdir(), `nova-market-no-env-${randomUUID()}`);
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = testSecret;
process.env.CORS_ORIGINS = 'http://localhost:5173';

const { Pool } = pg;
const pool = new Pool({ connectionString: databaseUrl, max: 5 });
const suffix = randomUUID().replaceAll('-', '');
const roleName = `S26_CONCURRENCY_${suffix}`;
const username = `s26_${suffix.slice(0, 25)}`;
const cashCode = `S26${suffix.slice(0, 7)}`;
const secondCashCode = `S26${suffix.slice(7, 14)}`;
const idempotencyKey = `s26:${randomUUID()}`;
let roleId;
let userId;
let cashRegisterId;
let secondCashRegisterId;
let shiftId;

async function createFixtures() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    roleId = (await client.query(
      'INSERT INTO rol(nombre,descripcion) VALUES ($1,$2) RETURNING id_rol',
      [roleName, 'Fixture ficticio para prueba de concurrencia Sesión 26'],
    )).rows[0].id_rol;
    userId = (await client.query(
      `INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash)
       VALUES ($1,'Prueba','Concurrencia',$2,'fixture-no-login') RETURNING id_usuario`,
      [roleId, username],
    )).rows[0].id_usuario;
    cashRegisterId = (await client.query(
      'INSERT INTO caja(codigo,descripcion) VALUES ($1,$2) RETURNING id_caja',
      [cashCode, `Fixture idempotencia ${suffix}`],
    )).rows[0].id_caja;
    secondCashRegisterId = (await client.query(
      'INSERT INTO caja(codigo,descripcion) VALUES ($1,$2) RETURNING id_caja',
      [secondCashCode, `Fixture idempotencia alternativa ${suffix}`],
    )).rows[0].id_caja;
    shiftId = (await client.query(
      `INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial,estado)
       VALUES ($1,$2,0,'ABIERTA') RETURNING id_cierre`,
      [cashRegisterId, userId],
    )).rows[0].id_cierre;
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupFixtures() {
  if (userId) {
    await pool.query('DELETE FROM auditoria WHERE id_usuario=$1', [userId]);
    await pool.query('DELETE FROM venta_idempotencia WHERE id_usuario=$1', [userId]);
    await pool.query('DELETE FROM venta WHERE id_usuario=$1', [userId]);
  }
  if (shiftId) await pool.query('DELETE FROM cierre_caja WHERE id_cierre=$1', [shiftId]);
  if (cashRegisterId) await pool.query('DELETE FROM caja WHERE id_caja=$1', [cashRegisterId]);
  if (secondCashRegisterId) await pool.query('DELETE FROM caja WHERE id_caja=$1', [secondCashRegisterId]);
  if (userId) await pool.query('DELETE FROM usuario WHERE id_usuario=$1', [userId]);
  if (roleId) await pool.query('DELETE FROM rol WHERE id_rol=$1', [roleId]);
}

try {
  const identity = (await pool.query(`SELECT current_database() AS database,current_user AS username,
    inet_server_addr()::text AS server_address,current_setting('TimeZone') AS timezone`)).rows[0];
  assert.equal(identity.database, 'nova_market_test');
  assert.equal(identity.username, 'nova_market_test_user');
  const migrations = await pool.query(`SELECT nombre FROM schema_migration
    WHERE nombre IN ('001_initial_schema.sql','002_support_functions.sql','003_sale_idempotency.sql')
    ORDER BY nombre`);
  assert.deepEqual(migrations.rows.map((row) => row.nombre), [
    '001_initial_schema.sql',
    '002_support_functions.sql',
    '003_sale_idempotency.sql',
  ]);
  console.log('SALE IDEMPOTENCY MIGRATIONS:', JSON.stringify(migrations.rows.map((row) => row.nombre)));
  console.log('SALE IDEMPOTENCY DATABASE:', JSON.stringify({
    database: identity.database,
    username: identity.username,
    clientHost: connection.hostname,
    clientPort: connection.port,
  }));

  await createFixtures();
  const app = (await import('../../src/app.js')).default;
  const token = jwt.sign({ sub: userId, role: 'CAJERO', username }, testSecret, { expiresIn: '2m' });
  const headers = {
    Authorization: `Bearer ${token}`,
    'Idempotency-Key': idempotencyKey,
  };
  const body = { cashRegisterId };

  const [first, second] = await Promise.all([
    request(app).post('/api/ventas').set(headers).send(body),
    request(app).post('/api/ventas').set(headers).send(body),
  ]);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal(first.body.success, true);
  assert.equal(second.body.success, true);
  assert.equal(first.body.data.id, second.body.data.id);
  assert.equal(
    [first, second].filter((response) => response.headers['idempotency-replayed'] === 'true').length,
    1,
  );

  const saleId = first.body.data.id;
  const persisted = await pool.query(`SELECT
    (SELECT count(*)::int FROM venta WHERE id_usuario=$1) AS sales,
    (SELECT count(*)::int FROM venta_idempotencia WHERE id_usuario=$1 AND clave=$2) AS idempotency_rows,
    (SELECT id_venta FROM venta_idempotencia WHERE id_usuario=$1 AND clave=$2) AS linked_sale`,
  [userId, idempotencyKey]);
  assert.equal(persisted.rows[0].sales, 1);
  assert.equal(persisted.rows[0].idempotency_rows, 1);
  assert.equal(Number(persisted.rows[0].linked_sale), Number(saleId));
  console.log('CONCURRENT RETRY:', JSON.stringify({
    statusCodes: [first.status, second.status],
    saleIds: [first.body.data.id, second.body.data.id],
    saleRows: persisted.rows[0].sales,
    idempotencyRows: persisted.rows[0].idempotency_rows,
  }));

  const conflict = await request(app).post('/api/ventas').set(headers)
    .send({ cashRegisterId: secondCashRegisterId });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  assert.equal(conflict.body.code, 'IDEMPOTENCY_KEY_REUSED');
  const afterConflict = await pool.query(`SELECT
    (SELECT count(*)::int FROM venta WHERE id_usuario=$1) AS sales,
    (SELECT count(*)::int FROM venta_idempotencia WHERE id_usuario=$1 AND clave=$2) AS idempotency_rows`,
  [userId, idempotencyKey]);
  assert.equal(afterConflict.rows[0].sales, 1);
  assert.equal(afterConflict.rows[0].idempotency_rows, 1);
  console.log('DIFFERENT CONTENT:', JSON.stringify({
    statusCode: conflict.status,
    code: conflict.body.code,
    saleRowsAfterConflict: afterConflict.rows[0].sales,
    idempotencyRowsAfterConflict: afterConflict.rows[0].idempotency_rows,
  }));
  console.log('PASS: PostgreSQL concurrent sale idempotency checks passed.');
} finally {
  try {
    await cleanupFixtures();
    const cleanup = await pool.query(`SELECT
      (SELECT count(*)::int FROM rol WHERE nombre=$1) AS roles,
      (SELECT count(*)::int FROM usuario WHERE usuario=$2) AS users,
      (SELECT count(*)::int FROM caja WHERE codigo IN ($3,$4)) AS registers,
      (SELECT count(*)::int FROM venta_idempotencia WHERE clave=$5) AS idempotency_rows`,
    [roleName, username, cashCode, secondCashCode, idempotencyKey]);
    assert.deepEqual(cleanup.rows[0], { roles: 0, users: 0, registers: 0, idempotency_rows: 0 });
    console.log('SALE FIXTURE CLEANUP:', JSON.stringify(cleanup.rows[0]));
  } finally {
    await pool.end();
  }
}
