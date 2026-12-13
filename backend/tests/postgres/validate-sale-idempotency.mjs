import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { setPool, closePool, transaction } from '../../src/config/database.js';
import { SaleRepository } from '../../src/repositories/sale.repository.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');
const parsed = new URL(databaseUrl);
assert.equal(parsed.hostname, '127.0.0.1');
assert.equal(parsed.port, '55432');
assert.equal(parsed.pathname, '/nova_market_test');
assert.equal(decodeURIComponent(parsed.username), 'nova_market_test_user');

const pool = new pg.Pool({ connectionString: databaseUrl, max: 8 });
setPool(pool);
const repository = new SaleRepository();
const suffix = randomUUID().replaceAll('-', '').slice(0, 6);
let roleId;
let userId;
let secondUserId;
let cashId;
let shiftId;
let rollbackCash;
let rollbackShift;
let concurrentCash;
let concurrentShift;
let secondCash;
let originalConnect;

try {
  const version = Number((await pool.query("SELECT current_setting('server_version_num') AS version")).rows[0].version);
  assert.equal(Math.floor(version / 10000), 16, 'isolated integration server must be PostgreSQL 16');
  const migration = await pool.query("SELECT 1 FROM schema_migration WHERE nombre='005_sale_creation_idempotency.sql'");
  assert.equal(migration.rowCount, 1, 'migration 005 must be recorded in isolated database');
  const table = await pool.query(`SELECT c.relrowsecurity FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='venta_idempotencia'`);
  assert.equal(table.rows[0]?.relrowsecurity, true, 'idempotency table must have RLS enabled');
  const clientGrants = await pool.query(`SELECT x.grantee, x.privilege_type FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r',c.relowner))) x
    WHERE n.nspname='public' AND c.relname='venta_idempotencia'
      AND (x.grantee=0 OR x.grantee IN (SELECT oid FROM pg_catalog.pg_roles
        WHERE rolname IN ('anon','authenticated','service_role')))`);
  assert.equal(clientGrants.rowCount, 0, 'PUBLIC and Supabase API roles must have no direct table privileges');

  roleId = (await pool.query('INSERT INTO rol(nombre,descripcion) VALUES ($1,$2) RETURNING id_rol', [`IDEM-${suffix}`, 'Isolated idempotency test role'])).rows[0].id_rol;
  userId = (await pool.query(`INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash,estado)
    VALUES ($1,'Idempotencia','Prueba',$2,'unused-test-hash','ACTIVO') RETURNING id_usuario`, [roleId, `idem_${suffix}`])).rows[0].id_usuario;
  cashId = (await pool.query('INSERT INTO caja(codigo,descripcion) VALUES ($1,$2) RETURNING id_caja', [`I-${suffix}`, 'Isolated idempotency test register'])).rows[0].id_caja;
  shiftId = (await pool.query(`INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial)
    VALUES ($1,$2,0) RETURNING id_cierre`, [cashId, userId])).rows[0].id_cierre;
  const actor = { userId, ip: '127.0.0.1' };
  const key = randomUUID();
  const fingerprint = 'a'.repeat(64);
  const input = { userId, cashRegisterId: cashId, idempotencyKey: key, fingerprint };

  const created = await repository.createOrReuse(input, actor);
  const replay = await repository.createOrReuse(input, actor);
  assert.equal(replay.saleId, created.saleId);
  assert.equal(replay.replayed, true);
  await assert.rejects(repository.createOrReuse({ ...input, fingerprint: 'b'.repeat(64) }, actor), (error) => error.code === 'IDEMPOTENCY_KEY_REUSED');
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta WHERE id_usuario=$1', [userId])).rows[0].count, 1);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta_idempotencia WHERE id_usuario=$1 AND clave=$2', [userId, key])).rows[0].count, 1);

  // A new key follows the established policy: reuse the user's active draft for this register.
  const secondKey = randomUUID();
  const second = await repository.createOrReuse({ ...input, idempotencyKey: secondKey }, actor);
  assert.equal(second.saleId, created.saleId);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta WHERE id_usuario=$1', [userId])).rows[0].count, 1);

  concurrentCash = (await pool.query('INSERT INTO caja(codigo,descripcion) VALUES ($1,$2) RETURNING id_caja', [`C-${suffix}`, 'Concurrent idempotency fixture'])).rows[0].id_caja;
  concurrentShift = (await pool.query('INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial) VALUES ($1,$2,0) RETURNING id_cierre', [concurrentCash, userId])).rows[0].id_cierre;
  const concurrentInput = { userId, cashRegisterId: concurrentCash, idempotencyKey: randomUUID(), fingerprint };
  const beforeConcurrentCreate = (await pool.query('SELECT count(*)::int AS count FROM venta WHERE id_usuario=$1', [userId])).rows[0].count;
  const [concurrentFirst, concurrentRetry] = await Promise.all([
    repository.createOrReuse(concurrentInput, actor),
    repository.createOrReuse(concurrentInput, actor),
  ]);
  assert.equal(concurrentFirst.saleId, concurrentRetry.saleId);
  assert.equal([concurrentFirst.replayed, concurrentRetry.replayed].filter(Boolean).length, 1);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta WHERE id_usuario=$1', [userId])).rows[0].count, beforeConcurrentCreate + 1);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta_idempotencia WHERE id_usuario=$1 AND clave=$2', [userId, concurrentInput.idempotencyKey])).rows[0].count, 1);

  secondUserId = (await pool.query(`INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash,estado)
    VALUES ($1,'Segundo','Cajero',$2,'unused-test-hash','ACTIVO') RETURNING id_usuario`, [roleId, `idem2_${suffix}`])).rows[0].id_usuario;
  secondCash = (await pool.query('INSERT INTO caja(codigo,descripcion) VALUES ($1,$2) RETURNING id_caja', [`U-${suffix}`, 'User-scope idempotency fixture'])).rows[0].id_caja;
  await pool.query('INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial) VALUES ($1,$2,0)', [secondCash, secondUserId]);
  const sharedKey = randomUUID();
  const firstUserResult = await repository.createOrReuse({ userId, cashRegisterId: cashId, idempotencyKey: sharedKey, fingerprint }, actor);
  const secondUserResult = await repository.createOrReuse({ userId: secondUserId, cashRegisterId: secondCash, idempotencyKey: sharedKey, fingerprint }, { userId: secondUserId, ip: '127.0.0.1' });
  assert.notEqual(firstUserResult.saleId, secondUserResult.saleId);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta_idempotencia WHERE clave=$1', [sharedKey])).rows[0].count, 2);

  // Simulate close owning the shift lock while sale creation starts concurrently.
  const closer = await pool.connect();
  await closer.query('BEGIN');
  await closer.query('SELECT id_cierre FROM cierre_caja WHERE id_cierre=$1 AND estado=\'ABIERTA\' FOR UPDATE', [shiftId]);
  const salesBeforeRace = (await pool.query('SELECT count(*)::int AS count FROM venta WHERE id_usuario=$1', [userId])).rows[0].count;
  const raceKey = randomUUID();
  const raceCreate = repository.createOrReuse({ ...input, idempotencyKey: raceKey }, actor);
  let waitingForShiftLock = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const activity = await pool.query(`SELECT 1 FROM pg_catalog.pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock'
        AND query LIKE '%public.cierre_caja%' AND pid <> pg_backend_pid()`);
    if (activity.rowCount) { waitingForShiftLock = true; break; }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(waitingForShiftLock, true, 'sale creation must be waiting on the locked cash shift row');
  await closer.query("UPDATE cierre_caja SET estado='CERRADA',fecha_cierre=NOW() WHERE id_cierre=$1", [shiftId]);
  await closer.query('COMMIT');
  closer.release();
  await assert.rejects(raceCreate, (error) => error.code === 'CASH_NOT_OPEN');
  assert.equal((await pool.query('SELECT estado FROM cierre_caja WHERE id_cierre=$1', [shiftId])).rows[0].estado, 'CERRADA');
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta WHERE id_usuario=$1', [userId])).rows[0].count, salesBeforeRace);

  // Rollback after the sale insert must leave neither a sale nor an idempotency row.
  rollbackCash = (await pool.query('INSERT INTO caja(codigo,descripcion) VALUES ($1,$2) RETURNING id_caja', [`R-${suffix}`, 'Rollback fixture'])).rows[0].id_caja;
  rollbackShift = (await pool.query('INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial) VALUES ($1,$2,0) RETURNING id_cierre', [rollbackCash, userId])).rows[0].id_cierre;
  const rollbackKey = randomUUID();
  const rollbackInput = { userId, cashRegisterId: rollbackCash, idempotencyKey: rollbackKey, fingerprint };
  originalConnect = pool.connect.bind(pool);
  pool.connect = async (...args) => {
    const client = await originalConnect(...args);
    const originalQuery = client.query.bind(client);
    client.query = async (sql, ...queryArgs) => {
      if (String(sql).includes('INSERT INTO public.venta_idempotencia')) {
        const error = new Error('isolated PostgreSQL failure injection');
        error.code = 'TEST_FAILURE_INJECTION';
        throw error;
      }
      return originalQuery(sql, ...queryArgs);
    };
    return client;
  };
  await assert.rejects(repository.createOrReuse(rollbackInput, actor), (error) => error.code === 'TEST_FAILURE_INJECTION');
  pool.connect = originalConnect;
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta WHERE id_usuario=$1 AND id_caja=$2', [userId, rollbackCash])).rows[0].count, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta_idempotencia WHERE id_usuario=$1 AND clave=$2', [userId, rollbackKey])).rows[0].count, 0);
  await pool.query('DELETE FROM cierre_caja WHERE id_cierre=$1', [rollbackShift]);
  await pool.query('DELETE FROM caja WHERE id_caja=$1', [rollbackCash]);
  console.log(`PostgreSQL ${Math.floor(version / 10000)} sale idempotency: migration, replay, payload conflict, user-scoped key, active-draft reuse, concurrent same-key creation, shift-close locking and rollback verified.`);
} finally {
  if (originalConnect) pool.connect = originalConnect;
  const userIds = [userId, secondUserId].filter(Boolean);
  const cashIds = [rollbackCash, concurrentCash, secondCash, cashId].filter(Boolean);
  const cleanup = await pool.connect();
  try {
    await cleanup.query('BEGIN');
    if (rollbackShift) await cleanup.query('DELETE FROM cierre_caja WHERE id_cierre=$1', [rollbackShift]);
    if (userIds.length) {
      await cleanup.query('DELETE FROM cierre_caja WHERE id_usuario = ANY($1::int[])', [userIds]);
      await cleanup.query('DELETE FROM comprobante WHERE id_venta IN (SELECT id_venta FROM venta WHERE id_usuario = ANY($1::int[]))', [userIds]);
      await cleanup.query('DELETE FROM venta WHERE id_usuario = ANY($1::int[])', [userIds]);
      await cleanup.query('DELETE FROM auditoria WHERE id_usuario = ANY($1::int[])', [userIds]);
      await cleanup.query('DELETE FROM usuario WHERE id_usuario = ANY($1::int[])', [userIds]);
    }
    if (cashIds.length) await cleanup.query('DELETE FROM caja WHERE id_caja = ANY($1::int[])', [cashIds]);
    if (roleId) await cleanup.query('DELETE FROM rol WHERE id_rol=$1', [roleId]);
    await cleanup.query('COMMIT');
  } catch (error) {
    await cleanup.query('ROLLBACK');
    throw error;
  } finally {
    cleanup.release();
  }
  await closePool();
}
