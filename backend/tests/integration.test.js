import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { DataType, newDb } from 'pg-mem';
import request from 'supertest';

let app;
let pool;
let tokens;
let ids;
let seedDatabase;
let seedLoginDemoUser;
let saleKeySequence = 100;
const authIdentities = new Map();
const demoPassword = String.fromCharCode(121, 105, 109, 105, 49, 50, 51);

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.DB_TARGET = 'supabase';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost/test';
  process.env.SUPABASE_URL = 'https://test.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'sb_publishable_test_key_1234567890';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  process.env.SCRALL_API_KEY = 'fake-scrall-test-key';
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  process.env.PAYMENT_GATEWAY_ENABLED = 'true';
  process.env.SUNAT_ENABLED = 'true';
  const memory = newDb({ autoCreateForeignKeyIndices: true });
  // pg-mem no implementa to_char(date, text); PostgreSQL 16 lo valida en tests/postgres.
  memory.public.registerFunction({
    name: 'to_char', args: [DataType.date, DataType.text], returns: DataType.text,
    implementation: (value, format) => {
      if (format !== 'YYYY-MM-DD') throw new Error('to_char emulado solo admite YYYY-MM-DD');
      return value == null ? null : new Date(value).toISOString().slice(0, 10);
    },
  });
  // pg-mem no implementa «timestamp AT TIME ZONE text» (sale-deletion.service.js lo usa;
  // PostgreSQL 16 lo valida en tests/postgres/validate-sale-deletion.mjs). pg-mem guarda los
  // TIMESTAMP como hora UTC de pared, así que en UTC la conversión conserva el instante.
  // Cualquier otra zona aborta para no ocultar usos no previstos.
  memory.public.registerOperator({
    operator: 'AT TIME ZONE', left: DataType.timestamp, right: DataType.text, returns: DataType.timestamptz,
    implementation: (value, zone) => {
      if (String(zone).toUpperCase() !== 'UTC') throw new Error(`AT TIME ZONE emulado solo admite UTC (recibió ${zone})`);
      return value;
    },
  });
  const adapter = memory.adapters.createPg();
  pool = new adapter.Pool();
  await pool.query(await fs.readFile(new URL('../database/migrations/001_initial_schema.sql', import.meta.url), 'utf8'));
  await pool.query('ALTER TABLE usuario ADD COLUMN auth_user_id VARCHAR(36)');
  await pool.query(await fs.readFile(new URL('../database/migrations/004_sales_payment_idempotency.sql', import.meta.url), 'utf8'));
  const saleIdempotencyMigration = await fs.readFile(new URL('../database/migrations/005_sale_creation_idempotency.sql', import.meta.url), 'utf8');
  // pg-mem lacks PostgreSQL RLS/DO and char_length support; PostgreSQL 16 validates the complete migration.
  const emulatedSaleMigration = saleIdempotencyMigration
    .split('ALTER TABLE public.venta_idempotencia ENABLE ROW LEVEL SECURITY;')[0]
    .replace('CHECK (char_length(huella) = 64)', 'CHECK (huella IS NOT NULL)');
  await pool.query(emulatedSaleMigration);
  await pool.query(await fs.readFile(new URL('../database/migrations/006_customer_birthdays.sql', import.meta.url), 'utf8'));
  // 010: pg-mem no ejecuta bloques DO ni RLS; se emulan la tabla de lotes y las
  // columnas id_lote_demo. PostgreSQL 16 valida la migración completa.
  const demoBatchMigration = await fs.readFile(new URL('../database/migrations/010_demo_data_batches.sql', import.meta.url), 'utf8');
  await pool.query(demoBatchMigration.split('DO $migration$')[0].replace('parametros JSONB,', 'parametros TEXT,'));
  for (const table of ['usuario', 'cliente', 'categoria', 'producto', 'proveedor', 'orden_compra', 'lote', 'caja', 'cierre_caja', 'venta', 'movimiento_inventario']) {
    await pool.query(`ALTER TABLE ${table} ADD COLUMN id_lote_demo INT REFERENCES lote_datos_demo(id_lote_demo)`);
  }
  // 012: tabla de reconocimientos de fidelidad (pg-mem no ejecuta el bloque DO de RLS).
  const loyaltyMigration = await fs.readFile(new URL('../database/migrations/012_customer_loyalty_milestones.sql', import.meta.url), 'utf8');
  // pg-mem no implementa el operador %; PostgreSQL 16 valida la CHECK real.
  await pool.query(loyaltyMigration.split('DO $migration$')[0].replace('hito % 500 = 0', 'hito IS NOT NULL'));
  // 013: pg-mem no ejecuta bloques DO, UPDATE de relleno ni char_length; se toman de la migración
  // las columnas nuevas, la tabla devolucion_pago y la secuencia de SKU. PostgreSQL valida la completa.
  const traceabilityMigration = await fs.readFile(new URL('../database/migrations/013_traceability_refunds_sku.sql', import.meta.url), 'utf8');
  const statement = (start) => {
    const from = traceabilityMigration.indexOf(start);
    assert.ok(from >= 0, `013 debe contener: ${start}`);
    return traceabilityMigration.slice(from, traceabilityMigration.indexOf(';', from) + 1);
  };
  await pool.query(statement('ALTER TABLE public.movimiento_inventario ADD COLUMN IF NOT EXISTS direccion').replace(' IF NOT EXISTS', ''));
  await pool.query(statement('ALTER TABLE public.movimiento_inventario ADD COLUMN IF NOT EXISTS stock_resultante').replace(' IF NOT EXISTS', ''));
  await pool.query(statement('CREATE TABLE IF NOT EXISTS public.devolucion_pago')
    .replace('CHECK (char_length(btrim(motivo)) >= 3)', 'CHECK (motivo IS NOT NULL)'));
  await pool.query('CREATE SEQUENCE producto_sku_seq START WITH 1');
  // 016: ajustes DEMO del contador anual (pg-mem no ejecuta el bloque DO de RLS).
  const adjustmentMigration = await fs.readFile(new URL('../database/migrations/016_demo_purchase_adjustments.sql', import.meta.url), 'utf8');
  await pool.query(adjustmentMigration.split('DO $migration$')[0]);
  const database = await import('../src/config/database.js');
  database.setPool(pool);
  ({ seedDatabase, seedLoginDemoUser } = await import('../src/services/seed.service.js'));
  await seedDatabase(pool, { adminPassword: 'NovaTest123!', demoPassword, nodeEnv: 'test' });
  // 015: pg-mem no ejecuta bloques DO; aquí se toma el índice de un turno por cajero. El alta de
  // CAJA-02 se hace en la prueba de cajas (con una segunda caja desde el inicio, pg-mem no resuelve
  // algunos JOIN del historial). PostgreSQL valida la migración completa.
  const cashMigration = await fs.readFile(new URL('../database/migrations/015_concurrent_cash_registers.sql', import.meta.url), 'utf8');
  await pool.query(cashMigration.slice(cashMigration.indexOf('CREATE UNIQUE INDEX'), cashMigration.indexOf('-- CAJA-01')).replaceAll('public.', ''));
  // Desde 014 solo existen ADMINISTRADOR y CAJERO: las cuentas registradas reciben CAJERO.
  const workerRole = await pool.query("SELECT id_rol FROM rol WHERE nombre='CAJERO'");
  const cashierRole = await pool.query("SELECT id_rol FROM rol WHERE nombre='CAJERO'");
  const seededUsers = (await pool.query('SELECT id_usuario,usuario,correo FROM usuario ORDER BY id_usuario')).rows;
  for (const [i, user] of seededUsers.entries()) {
    const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
    await pool.query('UPDATE usuario SET auth_user_id=$1 WHERE id_usuario=$2', [id, user.id_usuario]);
    authIdentities.set(`valid-${user.usuario}`, { id, email: user.correo });
  }
  const workerAuthId = '00000000-0000-4000-8000-999999999999';
  await pool.query(`INSERT INTO usuario(id_rol,nombre,apellido,correo,usuario,contrasena_hash,estado,auth_user_id)
    VALUES ($1,'Trabajador','Prueba','worker@example.test','worker','SUPABASE_AUTH_ONLY','ACTIVO',$2)`, [workerRole.rows[0].id_rol, workerAuthId]);
  authIdentities.set('valid-worker', { id: workerAuthId, email: 'worker@example.test' });
  const secondCashierAuthId = '00000000-0000-4000-8000-777777777777';
  await pool.query(`INSERT INTO usuario(id_rol,nombre,apellido,correo,usuario,contrasena_hash,estado,auth_user_id)
    VALUES ($1,'Segunda','Cajera','second-cashier@example.test','secondcashier','SUPABASE_AUTH_ONLY','ACTIVO',$2)`,
  [cashierRole.rows[0].id_rol, secondCashierAuthId]);
  authIdentities.set('valid-secondcashier', { id: secondCashierAuthId, email: 'second-cashier@example.test' });
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/auth/v1/user')) {
      const token = options.headers?.Authorization?.replace(/^Bearer\s+/i, '');
      if (token === 'expired-token') return new Response(JSON.stringify({ message: 'JWT expired' }), { status: 401 });
      if (token === 'provider-key-error') return new Response(JSON.stringify({ message: 'Invalid API key' }), { status: 401 });
      // Respuestas reales de GoTrue v2 (observadas en el stack E2E local, fase D1): 403 con código.
      if (token === 'gotrue-bad-jwt') return new Response(JSON.stringify({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT: token is expired' }), { status: 403 });
      if (token === 'gotrue-revoked') return new Response(JSON.stringify({ code: 403, error_code: 'session_not_found', msg: 'Session from session_id claim in JWT does not exist' }), { status: 403 });
      if (token === 'gotrue-banned') return new Response(JSON.stringify({ code: 403, error_code: 'user_banned', msg: 'User is banned' }), { status: 403 });
      const identity = authIdentities.get(token);
      return new Response(JSON.stringify(identity || { message: 'invalid token' }), { status: identity ? 200 : 401 });
    }
    if (String(url).endsWith('/auth/v1/admin/users') && options.method === 'POST') {
      const body = JSON.parse(options.body); const id = `10000000-0000-4000-8000-${String(Date.now()).slice(-12)}`;
      // Correos "sin-trigger": PostgreSQL local sin trigger en auth.users (no se crea perfil aquí).
      if (!body.email.includes('sin-trigger')) await pool.query(`INSERT INTO usuario(id_rol,nombre,apellido,correo,usuario,contrasena_hash,estado,auth_user_id)
        VALUES ($1,$2,$3,$4,$5,'SUPABASE_AUTH_ONLY','ACTIVO',$6)`, [workerRole.rows[0].id_rol,body.user_metadata.nombre,body.user_metadata.apellido,body.email,`wrk_${String(Date.now()).slice(-8)}`,id]);
      authIdentities.set(`valid-created-${id}`, { id, email: body.email });
      return new Response(JSON.stringify({ id, email: body.email }), { status: 200 });
    }
    if (String(url).includes('/auth/v1/admin/users/') && options.method === 'PUT') {
      return new Response(JSON.stringify({ id: String(url).split('/').pop() }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  app = (await import('../src/app.js')).default;

  async function login(login) {
    const user = (await pool.query('SELECT usuario,auth_user_id,correo FROM usuario WHERE LOWER(correo)=LOWER($1) OR LOWER(usuario)=LOWER($1) LIMIT 1', [login])).rows[0];
    assert.ok(user);
    return `valid-${user.usuario}`;
  }
  tokens = {
    admin: await login('admin'),
    cashier: await login('mlopez'),
    warehouse: await login('lperez'),
    inventory: await login('jtorres'),
    worker: await login('worker'),
    secondCashier: 'valid-secondcashier',
  };
  ids = {
    rice: (await pool.query(`SELECT id_producto FROM producto WHERE codigo_barra='7750000000123'`)).rows[0].id_producto,
    oil: (await pool.query(`SELECT id_producto FROM producto WHERE codigo_barra='7750000000789'`)).rows[0].id_producto,
    supplier: (await pool.query(`SELECT id_proveedor FROM proveedor LIMIT 1`)).rows[0].id_proveedor,
  };
});

after(async () => pool?.end());

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const saleKey = () => `00000000-0000-4000-8000-${String(saleKeySequence++).padStart(12, '0')}`;

async function withTransactionQueryFailure(fragment, work) {
  const originalConnect = pool.connect.bind(pool);
  let injected = false;
  pool.connect = async (...args) => {
    const client = await originalConnect(...args);
    const originalQuery = client.query.bind(client);
    client.query = async (sql, ...queryArgs) => {
      if (!injected && String(sql).includes(fragment)) {
        injected = true;
        const error = new Error('simulated isolated-test database failure');
        error.code = 'TEST_SIMULATED_FAILURE';
        throw error;
      }
      return originalQuery(sql, ...queryArgs);
    };
    return client;
  };
  try {
    return await work();
  } finally {
    pool.connect = originalConnect;
    assert.equal(injected, true, `failure injection did not match: ${fragment}`);
  }
}

async function createDraftSale() {
  const cashierId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='mlopez'")).rows[0].id_usuario;
  const openShift = await pool.query("SELECT 1 FROM cierre_caja WHERE id_caja=1 AND id_usuario=$1 AND estado='ABIERTA'", [cashierId]);
  if (!openShift.rowCount) {
    const opened = await request(app).post('/api/caja/apertura').set(auth(tokens.cashier))
      .send({ cashRegisterId: 1, initialAmount: 200 });
    assert.equal(opened.status, 201);
  }
  const created = await request(app).post('/api/ventas').set(auth(tokens.cashier)).set('Idempotency-Key', saleKey()).send({ cashRegisterId: 1 });
  assert.equal(created.status, 201);
  const sale = await request(app).post(`/api/ventas/${created.body.data.id}/items`).set(auth(tokens.cashier))
    .send({ productId: ids.rice, quantity: 1 });
  assert.equal(sale.status, 200);
  return sale.body.data;
}

test('health usa el contrato uniforme', async () => {
  const response = await request(app).get('/api/health');
  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.status, 'running');
  assert.equal(response.body.data.database, 'connected');
});

test('CORS permite Idempotency-Key en creación de venta y en pagos del POS', async () => {
  const response = await request(app).options('/api/ventas')
    .set('Origin', 'http://localhost:5173')
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'authorization,content-type,idempotency-key');
  assert.equal(response.status, 204);
  assert.equal(response.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.match(response.headers['access-control-allow-headers'], /Idempotency-Key/i);
});

test('login propio fue retirado, tokens arbitrarios fallan y rutas privadas requieren Supabase Auth', async () => {
  const invalid = await request(app).post('/api/auth/login').send({ login: 'admin', password: 'Incorrecta1!' });
  assert.equal(invalid.status, 404);
  const protectedResponse = await request(app).get('/api/productos');
  assert.equal(protectedResponse.status, 401);
  const forged = await request(app).get('/api/productos').set(auth('arbitrary-token'));
  assert.equal(forged.status, 401);
  const expired = await request(app).get('/api/productos').set(auth('expired-token'));
  assert.equal(expired.status, 401); assert.equal(expired.body.code, 'INVALID_TOKEN');
  // GoTrue responde 403 a JWT inválidos/expirados (bad_jwt) y a sesiones revocadas (session_not_found):
  // para la API son autenticaciones fallidas (401). Otro 403 del proveedor (cuenta bloqueada) sigue siendo 403.
  for (const token of ['gotrue-bad-jwt', 'gotrue-revoked']) {
    const rejected = await request(app).get('/api/productos').set(auth(token));
    assert.equal(rejected.status, 401, token); assert.equal(rejected.body.code, 'INVALID_TOKEN', token);
  }
  const banned = await request(app).get('/api/productos').set(auth('gotrue-banned'));
  assert.equal(banned.status, 403); assert.equal(banned.body.code, 'AUTH_IDENTITY_REJECTED');
  // Un usuario autenticado sin permiso sigue recibiendo 403.
  assert.equal((await request(app).get('/api/auditoria').set(auth(tokens.cashier))).status, 403);
  const keyFailure = await request(app).get('/api/productos').set(auth('provider-key-error'));
  assert.equal(keyFailure.status, 503); assert.equal(keyFailure.body.code, 'AUTH_PROVIDER_CONFIG');
  assert.equal((await request(app).get('/api/productos').set(auth(tokens.admin))).status, 200);
});

test('auth distingue fallos de Supabase, del esquema y de PostgreSQL sin filtrar secretos', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { const error = new Error('network'); error.cause = { code: 'EAI_AGAIN' }; throw error; };
  const providerDown = await request(app).get('/api/auth/me').set(auth(tokens.admin));
  assert.equal(providerDown.status, 503);
  assert.equal(providerDown.body.code, 'AUTH_PROVIDER_UNAVAILABLE');

  globalThis.fetch = originalFetch;
  const { UserRepository } = await import('../src/repositories/user.repository.js');
  const originalLookup = UserRepository.prototype.findByAuthUserId;
  try {
    UserRepository.prototype.findByAuthUserId = async () => { const error = new Error('missing column'); error.code = '42703'; throw error; };
    const schemaFailure = await request(app).get('/api/auth/me').set(auth(tokens.admin));
    assert.equal(schemaFailure.status, 500);
    assert.equal(schemaFailure.body.code, 'PROFILE_SCHEMA_ERROR');

    UserRepository.prototype.findByAuthUserId = async () => { const error = new Error('db offline'); error.code = 'ECONNREFUSED'; throw error; };
    const dbFailure = await request(app).get('/api/auth/me').set(auth(tokens.admin));
    assert.equal(dbFailure.status, 503);
    assert.equal(dbFailure.body.code, 'DATABASE_UNAVAILABLE');
  } finally {
    UserRepository.prototype.findByAuthUserId = originalLookup;
  }

  const unlinkedIdentity = '00000000-0000-4000-8000-888888888888';
  authIdentities.set('valid-unlinked-diagnostic', { id: unlinkedIdentity, email: 'unlinked@example.test' });
  const unlinked = await request(app).get('/api/auth/me').set(auth('valid-unlinked-diagnostic'));
  assert.equal(unlinked.status, 403);
  assert.equal(unlinked.body.code, 'PROFILE_NOT_LINKED');
});

test('autorización por rol se aplica en backend', async () => {
  const response = await request(app).get('/api/usuarios').set(auth(tokens.cashier));
  assert.equal(response.status, 403);
  assert.equal(response.body.code, 'FORBIDDEN');
});

test('Supabase Auth entrega perfiles de cajero registrado y administrador con permisos vigentes', async () => {
  const admin = await request(app).get('/api/auth/me').set(auth(tokens.admin));
  assert.equal(admin.status, 200);
  assert.equal(admin.body.data.rol, 'ADMINISTRADOR');

  const worker = await request(app).get('/api/auth/me').set(auth(tokens.worker));
  assert.equal(worker.status, 200);
  assert.equal(worker.body.data.rol, 'CAJERO');
  assert.equal((await request(app).get('/api/productos').set(auth(tokens.worker))).status, 200);
  assert.equal((await request(app).get('/api/inventario').set(auth(tokens.worker))).status, 403);
  assert.equal((await request(app).get('/api/inventario/alertas').set(auth(tokens.worker))).status, 403);
  const denied = await request(app).post('/api/inventario/movimientos').set(auth(tokens.worker)).send({});
  assert.equal(denied.status, 403);
});

test('solo existen ADMINISTRADOR y CAJERO, y el cajero no accede a funciones de administración', async () => {
  const roles = await request(app).get('/api/roles').set(auth(tokens.admin));
  assert.equal(roles.status, 200);
  assert.deepEqual(roles.body.data.map((role) => role.name), ['ADMINISTRADOR', 'CAJERO']);
  const cashierOnly = (await pool.query("SELECT DISTINCT r.nombre FROM usuario u JOIN rol r USING (id_rol) WHERE u.usuario <> 'admin' AND u.usuario <> 'yimi' ORDER BY 1")).rows.map((row) => row.nombre);
  assert.deepEqual(cashierOnly, ['CAJERO']);
  for (const token of [tokens.cashier, tokens.warehouse, tokens.inventory, tokens.worker]) {
    for (const path of ['/api/usuarios', '/api/roles', '/api/configuracion', '/api/auditoria', '/api/respaldos', '/api/proveedores',
      '/api/ordenes-compra', '/api/inventario', '/api/inventario/movimientos', '/api/inventario/alertas', '/api/inventario/lotes', '/api/reportes/historial']) {
      assert.equal((await request(app).get(path).set(auth(token))).status, 403, path);
    }
    assert.equal((await request(app).post('/api/productos').set(auth(token)).send({})).status, 403);
    assert.equal((await request(app).post('/api/categorias').set(auth(token)).send({})).status, 403);
    // Un cajero no puede cambiar roles (ni el suyo).
    const self = (await request(app).get('/api/auth/me').set(auth(token))).body.data;
    assert.equal((await request(app).put(`/api/usuarios/${self.id_usuario ?? self.id}`).set(auth(token)).send({ roleId: 1 })).status, 403);
    for (const path of ['/api/productos', '/api/caja/estado', '/api/ventas/historial', '/api/clientes']) {
      assert.equal((await request(app).get(path).set(auth(token))).status, 200, path);
    }
  }
  for (const path of ['/api/usuarios', '/api/roles', '/api/configuracion', '/api/auditoria', '/api/inventario', '/api/proveedores', '/api/ordenes-compra']) {
    assert.equal((await request(app).get(path).set(auth(tokens.admin))).status, 200, path);
  }
});

test('inactivos, bloqueados y perfiles sin vínculo no acceden; el rol procede de PostgreSQL', async () => {
  const adminId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='admin'")).rows[0].id_usuario;
  const adminUuid = (await pool.query('SELECT auth_user_id FROM usuario WHERE id_usuario=$1', [adminId])).rows[0].auth_user_id;
  for (const state of ['INACTIVO', 'BLOQUEADO']) {
    await pool.query('UPDATE usuario SET estado=$1 WHERE id_usuario=$2', [state, adminId]);
    const denied = await request(app).get('/api/productos').set(auth(tokens.admin));
    assert.equal(denied.status, 403); assert.equal(denied.body.code, 'USER_INACTIVE');
  }
  await pool.query("UPDATE usuario SET estado='ACTIVO',auth_user_id=NULL WHERE id_usuario=$1", [adminId]);
  const unlinked = await request(app).get('/api/productos').set(auth(tokens.admin));
  assert.equal(unlinked.status, 403); assert.equal(unlinked.body.code, 'PROFILE_NOT_LINKED');
  await pool.query('UPDATE usuario SET auth_user_id=$1 WHERE id_usuario=$2', [adminUuid, adminId]);
  const adminRole = (await pool.query("SELECT id_rol FROM rol WHERE nombre='ADMINISTRADOR'")).rows[0].id_rol;
  const workerId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='worker'")).rows[0].id_usuario;
  await pool.query('UPDATE usuario SET id_rol=$1 WHERE id_usuario=$2', [adminRole, workerId]);
  assert.equal((await request(app).get('/api/usuarios').set(auth(tokens.worker))).status, 200);
  const cashierRoleId = (await pool.query("SELECT id_rol FROM rol WHERE nombre='CAJERO'")).rows[0].id_rol;
  await pool.query('UPDATE usuario SET id_rol=$1 WHERE id_usuario=$2', [cashierRoleId, workerId]);
});

test('cuenta local yimi conserva su perfil y su rol administrativo histórico', async () => {
  const response = await request(app).get('/api/auth/me').set(auth(`valid-yimi`));
  assert.equal(response.status, 200);
  assert.equal(response.body.data.usuario, 'yimi');
  assert.equal(response.body.data.rol, 'ADMINISTRADOR');
  const stored = await pool.query('SELECT contrasena_hash FROM usuario WHERE usuario=$1', ['yimi']);
  assert.notEqual(stored.rows[0].contrasena_hash, demoPassword);
  assert.match(stored.rows[0].contrasena_hash, /^\$2[aby]\$/);
  const protectedResponse = await request(app).get('/api/usuarios').set(auth('valid-yimi'));
  assert.equal(protectedResponse.status, 200);
  await pool.query(`UPDATE usuario SET nombre='Perfil anterior',apellido='Local',estado='INACTIVO' WHERE usuario=$1`, ['yimi']);
  await seedDatabase(pool, { adminPassword: 'NovaTest123!', demoPassword, nodeEnv: 'test' });
  const repaired = await pool.query('SELECT nombre,apellido,estado FROM usuario WHERE usuario=$1', ['yimi']);
  assert.equal(repaired.rowCount, 1);
  assert.equal(repaired.rows[0].nombre, 'Usuario Demo');
  assert.equal(repaired.rows[0].apellido, 'Local');
  assert.equal(repaired.rows[0].estado, 'ACTIVO');
});

test('seed no crea la cuenta demo en producción', async () => {
  await pool.query('DELETE FROM usuario WHERE usuario=$1', ['yimi']);
  await seedDatabase(pool, { adminPassword: 'NovaTest123!', demoPassword, nodeEnv: 'Production' });
  assert.equal((await pool.query('SELECT count(*)::int AS total FROM usuario WHERE usuario=$1', ['yimi'])).rows[0].total, 0);
  await seedDatabase(pool, { adminPassword: 'NovaTest123!', demoPassword, nodeEnv: 'test' });
  assert.equal((await pool.query('SELECT count(*)::int AS total FROM usuario WHERE usuario=$1', ['yimi'])).rows[0].total, 1);
});

test('fixture local conserva su hash histórico sin reactivar el login propio', async () => {
  const password = 'DemoLoginTest123!';
  await assert.rejects(seedLoginDemoUser(pool, { password, nodeEnv: 'Production' }), /deshabilitada en producción/);
  const cashierRoleForCollision = (await pool.query("SELECT id_rol FROM rol WHERE nombre='CAJERO'")).rows[0].id_rol;
  await pool.query(`INSERT INTO usuario(id_rol,nombre,apellido,correo,usuario,contrasena_hash)
    VALUES ($1,'Otra','Cuenta','other-user@example.test','admin123','keep-this-hash')`, [cashierRoleForCollision]);
  await pool.query(`INSERT INTO usuario(id_rol,nombre,apellido,correo,usuario,contrasena_hash)
    VALUES ((SELECT id_rol FROM rol WHERE nombre='ADMINISTRADOR'),'Cuenta','Anterior','admin123@gmail.com','old-admin-demo','keep-target-hash')`);
  await assert.rejects(seedLoginDemoUser(pool, { password, nodeEnv: 'test' }), /correo o usuario está asociado a otra cuenta/);
  const collisionUsers = await pool.query(`SELECT correo,usuario,contrasena_hash FROM usuario
    WHERE correo IN ('other-user@example.test','admin123@gmail.com') ORDER BY correo`);
  assert.deepEqual(collisionUsers.rows.map(({ correo,usuario,contrasena_hash }) => [correo,usuario,contrasena_hash]), [
    ['admin123@gmail.com','old-admin-demo','keep-target-hash'],
    ['other-user@example.test','admin123','keep-this-hash'],
  ]);
  await pool.query("DELETE FROM usuario WHERE correo IN ('other-user@example.test','admin123@gmail.com')");

  const created = await seedLoginDemoUser(pool, { password, nodeEnv: 'test' });
  assert.equal(created.action, 'created');
  assert.equal(created.email, 'admin123@gmail.com');

  const stored = await pool.query(`SELECT u.id_usuario,u.id_rol,u.correo,u.usuario,u.estado,u.contrasena_hash,r.nombre AS rol
    FROM usuario u JOIN rol r ON r.id_rol=u.id_rol WHERE u.correo=$1`, ['admin123@gmail.com']);
  assert.equal(stored.rowCount, 1);
  assert.equal(stored.rows[0].usuario, 'admin123');
  assert.equal(stored.rows[0].rol, 'ADMINISTRADOR');
  assert.equal(stored.rows[0].estado, 'ACTIVO');
  assert.notEqual(stored.rows[0].contrasena_hash, password);
  assert.match(stored.rows[0].contrasena_hash, /^\$2[aby]\$/);

  assert.equal((await request(app).post('/api/auth/login').send({ login: 'admin123@gmail.com', password })).status, 404);
  assert.equal((await pool.query('SELECT auth_user_id FROM usuario WHERE correo=$1', ['admin123@gmail.com'])).rows[0].auth_user_id, null);

  const updated = await seedLoginDemoUser(pool, { password: 'UpdatedDemoTest123!', nodeEnv: 'test' });
  assert.equal(updated.action, 'updated');
  assert.equal(updated.id, created.id);
  assert.equal((await pool.query('SELECT id_usuario FROM usuario WHERE correo=$1', ['admin123@gmail.com'])).rowCount, 1);

});

test('alta administrativa crea usuario en Auth y persiste su perfil vinculado', async () => {
  const created = await request(app).post('/api/usuarios').set(auth(tokens.admin)).send({
    roleId: 2, name: 'Prueba', surname: 'Local', email: 'alta-prueba@example.test', username: 'alta-prueba', password: 'StrongTest123!',
  });
  assert.equal(created.status, 201);
  assert.equal(Object.hasOwn(created.body.data, 'contrasena_hash'), false);
  const stored = await pool.query('SELECT contrasena_hash FROM usuario WHERE usuario=$1', ['alta-prueba']);
  assert.equal(stored.rows[0].contrasena_hash, 'SUPABASE_AUTH_ONLY');
  const profile = await pool.query('SELECT auth_user_id,id_rol FROM usuario WHERE usuario=$1', ['alta-prueba']);
  assert.ok(profile.rows[0].auth_user_id);
  assert.equal(profile.rows[0].id_rol, 2);
});

test('alta administrativa sin trigger de auth.users (PostgreSQL local) crea el perfil vinculado desde el backend', async () => {
  const created = await request(app).post('/api/usuarios').set(auth(tokens.admin)).send({
    roleId: 2, name: 'Cajera', surname: 'Docker', email: 'sin-trigger@example.test', username: 'cajera-docker', password: 'StrongTest123!',
  });
  assert.equal(created.status, 201);
  const profile = (await pool.query('SELECT auth_user_id, id_rol, correo, contrasena_hash, estado FROM usuario WHERE usuario=$1', ['cajera-docker'])).rows[0];
  assert.ok(profile.auth_user_id);
  assert.deepEqual([profile.id_rol, profile.correo, profile.contrasena_hash, profile.estado], [2, 'sin-trigger@example.test', 'SUPABASE_AUTH_ONLY', 'ACTIVO']);
});

test('categorías y productos se crean, relacionan, consultan y actualizan con permisos', async () => {
  const forbidden = await request(app).post('/api/categorias').set(auth(tokens.cashier)).send({ name: 'Sin permiso' });
  assert.equal(forbidden.status, 403);

  const category = await request(app).post('/api/categorias').set(auth(tokens.admin))
    .send({ name: 'Prueba automatizada', description: 'Categoría de integración' });
  assert.equal(category.status, 201);

  const product = await request(app).post('/api/productos').set(auth(tokens.admin)).send({
    categoryId: category.body.data.id,
    code: 'TEST-CRUD-001',
    name: 'Producto de integración',
    description: 'Registro temporal de pruebas',
    price: 2.5,
    minimumStock: 1,
    maximumStock: 10,
    initialStock: 4,
    location: 'TEST-01',
  });
  assert.equal(product.status, 201);
  assert.equal(product.body.data.categoryId, category.body.data.id);
  assert.equal(product.body.data.stock, 4);
  assert.equal(product.body.data.location, 'TEST-01');

  const updated = await request(app).put(`/api/productos/${product.body.data.id}`).set(auth(tokens.admin))
    .send({ price: 3.25, maximumStock: 12, active: false });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.price, 3.25);
  assert.equal(updated.body.data.maximumStock, 12);
  assert.equal(updated.body.data.active, false);
  const search = await request(app).get('/api/productos?q=Producto%20de%20integraci%C3%B3n').set(auth(tokens.admin));
  assert.ok(search.body.data.some((item) => item.code === 'TEST-CRUD-001'));
});

test('flujo completo de apertura, venta, pago, inventario, comprobante y cierre', async () => {
  const opened = await request(app).post('/api/caja/apertura').set(auth(tokens.cashier))
    .send({ cashRegisterId: 1, initialAmount: 200 });
  assert.equal(opened.status, 201);

  const duplicate = await request(app).post('/api/caja/apertura').set(auth(tokens.cashier))
    .send({ cashRegisterId: 1, initialAmount: 100 });
  assert.equal(duplicate.status, 409);

  const created = await request(app).post('/api/ventas').set(auth(tokens.cashier)).set('Idempotency-Key', saleKey()).send({ cashRegisterId: 1 });
  assert.equal(created.status, 201);
  const saleId = created.body.data.id;

  const added = await request(app).post(`/api/ventas/${saleId}/items`).set(auth(tokens.cashier))
    .send({ productId: ids.rice, quantity: 1 });
  assert.equal(added.status, 200);
  assert.equal(added.body.data.total, 24.9);

  const noStock = await request(app).post(`/api/ventas/${saleId}/items`).set(auth(tokens.cashier))
    .send({ productId: ids.rice, quantity: 9999 });
  assert.equal(noStock.status, 409);

  const external = await request(app).post(`/api/ventas/${saleId}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', '00000000-0000-4000-8000-000000000001')
    .send({ method: 'YAPE', amount: 24.9, reference: 'demo' });
  assert.equal(external.status, 503);
  assert.equal(external.body.code, 'INTEGRATION_NOT_CONFIGURED');

  const insufficient = await request(app).post(`/api/ventas/${saleId}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', '00000000-0000-4000-8000-000000000002')
    .send({ method: 'EFECTIVO', amount: 24.9, receivedAmount: 20 });
  assert.equal(insufficient.status, 422);

  const paid = await request(app).post(`/api/ventas/${saleId}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', '00000000-0000-4000-8000-000000000003')
    .send({ method: 'EFECTIVO', amount: 24.9, receivedAmount: 30 });
  assert.equal(paid.status, 201);
  assert.equal(paid.body.data.change, 5.1);

  const confirmed = await request(app).post(`/api/ventas/${saleId}/confirmar`).set(auth(tokens.cashier));
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.data.status, 'PAGADA');
  const inventory = await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.rice]);
  assert.equal(inventory.rows[0].stock_actual, 31);
  const movement = await pool.query(`SELECT 1 FROM movimiento_inventario WHERE referencia=$1 AND tipo_movimiento='SALIDA_VENTA'`, [`VENTA-${saleId}`]);
  assert.equal(movement.rowCount, 1);

  const receipt = await request(app).post('/api/comprobantes').set(auth(tokens.cashier))
    .send({ saleId, type: 'BOLETA', client: null });
  assert.equal(receipt.status, 201);
  assert.equal(receipt.body.data.estado, 'GENERADO');
  assert.equal(receipt.body.data.externalStatus, 'INTEGRACION_NO_CONFIGURADA');

  const closed = await request(app).post('/api/caja/cierre').set(auth(tokens.cashier))
    .send({ cashRegisterId: 1, countedAmount: 224.9 });
  assert.equal(closed.status, 200);
  assert.equal(closed.body.data.difference, 0);
});

test('movimiento de inventario valida rol y crea alerta de stock', async () => {
  const stockBeforeInvalid = (await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.oil])).rows[0].stock_actual;
  const invalidQuantity = await request(app).post('/api/inventario/movimientos').set(auth(tokens.admin))
    .send({ productId: ids.oil, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 0, reason: 'Invalid quantity' });
  assert.equal(invalidQuantity.status, 422);
  const invalidType = await request(app).post('/api/inventario/movimientos').set(auth(tokens.admin))
    .send({ productId: ids.oil, type: 'UNKNOWN', quantity: 1, reason: 'Invalid movement type' });
  assert.equal(invalidType.status, 422);
  assert.equal((await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.oil])).rows[0].stock_actual, stockBeforeInvalid);

  const movement = await request(app).post('/api/inventario/movimientos').set(auth(tokens.admin))
    .send({ productId: ids.oil, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 2, reason: 'Conteo físico' });
  assert.equal(movement.status, 201);
  assert.equal(movement.body.data.resultingStock, 6);
  const alerts = await request(app).get('/api/inventario/alertas').set(auth(tokens.admin));
  assert.equal(alerts.status, 200);
  assert.ok(alerts.body.data.some((alert) => alert.productId === ids.oil));
  const alert = alerts.body.data.find((item) => item.productId === ids.oil);
  const attended = await request(app).patch(`/api/inventario/alertas/${alert.id}/atender`).set(auth(tokens.admin));
  assert.equal(attended.status, 200);
});

test('orden de compra conserva detalles y recepción incrementa stock', async () => {
  const created = await request(app).post('/api/ordenes-compra').set(auth(tokens.admin)).send({
    supplierId: ids.supplier,
    items: [{ productId: ids.oil, quantity: 10, price: 7.5 }],
  });
  assert.equal(created.status, 201);
  const order = created.body.data;
  assert.equal(order.details.length, 1);
  await request(app).patch(`/api/ordenes-compra/${order.id}/estado`).set(auth(tokens.admin)).send({ status: 'APROBADA' }).expect(200);
  await request(app).patch(`/api/ordenes-compra/${order.id}/estado`).set(auth(tokens.admin)).send({ status: 'ENVIADA' }).expect(200);
  const reception = await request(app).post(`/api/ordenes-compra/${order.id}/recepcion`).set(auth(tokens.admin)).send({
    items: [{ detailId: order.details[0].id, quantity: 10, lotNumber: 'LT-TEST-01', expirationDate: '2027-10-01' }],
  });
  assert.equal(reception.status, 200);
  assert.equal(reception.body.data.status, 'RECIBIDA');
  const inventory = await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.oil]);
  assert.equal(inventory.rows[0].stock_actual, 16);
  const lot = await pool.query(`SELECT 1 FROM lote WHERE numero_lote='LT-TEST-01'`);
  assert.equal(lot.rowCount, 1);
});

test('factura exige RUC y respaldo no finge integración', async () => {
  const { Factura } = await import('../src/models/Comprobante.js');
  assert.throws(() => new Factura({ type: 'FACTURA', client: { name: 'Cliente sin RUC' } }).validate(), /RUC de 11 dígitos/);
  const backup = await request(app).post('/api/respaldos').set(auth(tokens.admin));
  assert.equal(backup.status, 503);
  assert.equal(backup.body.code, 'INTEGRATION_NOT_CONFIGURED');
  const report = await request(app).get('/api/reportes/inventario').set(auth(tokens.admin));
  assert.equal(report.status, 200);
  assert.equal(report.body.success, true);
  assert.equal(report.body.data.type, 'inventario');
  assert.ok(report.body.data.generatedAt);
  assert.ok(report.body.data.rows.length > 0);
  const salesReport = await request(app).get('/api/reportes/ventas').set(auth(tokens.admin));
  assert.equal(salesReport.status, 200);
  assert.equal(salesReport.body.data.type, 'ventas');
  assert.equal(salesReport.body.data.rows[0].transactions, 1);
  assert.equal(Number(salesReport.body.data.rows[0].total), 24.9);

  const cashierId = (await pool.query('SELECT id_usuario FROM usuario WHERE usuario=$1', ['mlopez'])).rows[0].id_usuario;
  const draft = await pool.query(`INSERT INTO venta(id_usuario,id_caja,total,estado)
    VALUES ($1,1,124.5,'EN_PROCESO') RETURNING id_venta`, [cashierId]);
  await pool.query(`INSERT INTO detalle_venta(id_venta,id_producto,cantidad,precio_unitario,subtotal)
    VALUES ($1,$2,5,24.9,124.5)`, [draft.rows[0].id_venta, ids.rice]);
  const productReport = await request(app).get('/api/reportes/productos').set(auth(tokens.admin));
  assert.equal(productReport.body.data.type, 'productos');
  const rice = productReport.body.data.rows.find((row) => row.id === ids.rice);
  assert.equal(rice.units, 1);
  assert.equal(Number(rice.total), 24.9);
  assert.deepEqual(productReport.body.data.rows.map((row) => row.units), [...productReport.body.data.rows.map((row) => row.units)].sort((a, b) => b - a));
  const cashReport = await request(app).get('/api/reportes/caja').set(auth(tokens.admin));
  assert.equal(cashReport.status, 200);
  assert.equal(cashReport.body.data.type, 'caja');
  assert.equal(Number(cashReport.body.data.rows[0].cashPayments), 24.9);
  assert.equal(Number(cashReport.body.data.rows[0].cardPayments), 0);

  const adminId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='admin'")).rows[0].id_usuario;
  const history = await pool.query('SELECT id_usuario,tipo,nombre,descripcion FROM reporte ORDER BY id_reporte');
  assert.equal(history.rowCount, 4);
  assert.ok(history.rows.every((entry) => entry.id_usuario === adminId));
  assert.deepEqual(history.rows.map((entry) => entry.tipo), ['INVENTARIO', 'VENTAS', 'PRODUCTOS', 'CAJA']);
  assert.deepEqual(history.rows.map((entry) => entry.nombre), ['Reporte de inventario', 'Reporte de ventas', 'Reporte de productos', 'Reporte de caja']);
  assert.ok(history.rows.every((entry) => /^Registros generados: \d+$/.test(entry.descripcion)));

  const historyCount = history.rowCount;
  const unknown = await request(app).get('/api/reportes/no-existe').set(auth(tokens.admin));
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.code, 'REPORT_NOT_FOUND');
  assert.equal((await pool.query('SELECT id_reporte FROM reporte')).rowCount, historyCount);
  const forbiddenReport = await request(app).get('/api/reportes/ventas').set(auth(tokens.cashier));
  assert.equal(forbiddenReport.status, 403);
  assert.equal(forbiddenReport.body.code, 'FORBIDDEN');
});

test('exportación de reportes respeta flag y rol, y registra historial una sola vez', async () => {
  const { env } = await import('../src/config/env.js');
  const previous = env.features.reportExport;
  try {
    env.features.reportExport = false;
    const disabled = await request(app).get('/api/reportes/productos/export').set(auth(tokens.admin));
    assert.equal(disabled.status, 503);
    assert.equal(disabled.body.code, 'FEATURE_DISABLED');

    env.features.reportExport = true;
    const before = (await pool.query('SELECT count(*)::int AS count FROM reporte')).rows[0].count;
    const forbidden = await request(app).get('/api/reportes/productos/export').set(auth(tokens.cashier));
    assert.equal(forbidden.status, 403);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM reporte')).rows[0].count, before);

    const exported = await request(app).get('/api/reportes/productos/export?from=2026-01-01').set(auth(tokens.admin));
    assert.equal(exported.status, 200);
    assert.match(exported.headers['content-type'], /text\/csv/);
    assert.match(exported.headers['content-disposition'], /reporte-productos\.csv/);
    assert.match(exported.text, /producto|units|total/i);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM reporte')).rows[0].count, before + 1);
  } finally {
    env.features.reportExport = previous;
  }
});

test('auditoría contiene operaciones críticas ejecutadas', async () => {
  const response = await request(app).get('/api/auditoria').set(auth(tokens.admin));
  assert.equal(response.status, 200);
  const actions = response.body.data.map((row) => row.action);
  assert.ok(actions.includes('VENTA_CONFIRMADA'));
  assert.ok(actions.includes('CIERRE_CAJA'));
  assert.ok(actions.includes('MERCADERIA_RECEPCIONADA'));
});

test('cajero emite comprobante de su propia venta pagada', async () => {
  const cashierId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='mlopez'")).rows[0].id_usuario;
  const sale = await pool.query(
    "INSERT INTO venta(id_usuario,id_caja,total,estado) VALUES ($1,1,12.50,'PAGADA') RETURNING id_venta",
    [cashierId],
  );
  const saleId = sale.rows[0].id_venta;

  const response = await request(app).post('/api/comprobantes').set(auth(tokens.cashier))
    .send({ saleId, type: 'BOLETA', client: null });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.estado, 'GENERADO');
  const persisted = await pool.query('SELECT id_venta FROM comprobante WHERE id_comprobante=$1', [response.body.data.id_comprobante]);
  assert.equal(persisted.rows[0].id_venta, saleId);
});

test('cajero no puede emitir comprobante para la venta de otro cajero', async () => {
  const otherCashierId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='secondcashier'")).rows[0].id_usuario;
  const sale = await pool.query(
    "INSERT INTO venta(id_usuario,id_caja,total,estado) VALUES ($1,1,15.00,'PAGADA') RETURNING id_venta",
    [otherCashierId],
  );
  const saleId = sale.rows[0].id_venta;

  const response = await request(app).post('/api/comprobantes').set(auth(tokens.cashier))
    .send({ saleId, type: 'BOLETA', client: null });

  assert.equal(response.status, 404);
  assert.equal(response.body.code, 'SALE_NOT_FOUND');
  assert.equal((await pool.query('SELECT 1 FROM comprobante WHERE id_venta=$1', [saleId])).rowCount, 0);
});

test('no emite comprobante para una venta inexistente ni para una venta no pagada', async () => {
  const cashierId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='mlopez'")).rows[0].id_usuario;
  const unpaid = await pool.query(
    "INSERT INTO venta(id_usuario,id_caja,total,estado) VALUES ($1,1,15.00,'EN_PROCESO') RETURNING id_venta",
    [cashierId],
  );
  const receiptsBeforeMissing = (await pool.query('SELECT count(*)::int AS count FROM comprobante')).rows[0].count;
  const missing = await request(app).post('/api/comprobantes').set(auth(tokens.cashier))
    .send({ saleId: 999999999, type: 'BOLETA', client: null });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'SALE_NOT_FOUND');
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM comprobante')).rows[0].count, receiptsBeforeMissing);

  const notPaid = await request(app).post('/api/comprobantes').set(auth(tokens.cashier))
    .send({ saleId: unpaid.rows[0].id_venta, type: 'BOLETA', client: null });
  assert.equal(notPaid.status, 409);
  assert.equal(notPaid.body.code, 'SALE_NOT_PAID');
  assert.equal((await pool.query('SELECT 1 FROM comprobante WHERE id_venta=$1', [unpaid.rows[0].id_venta])).rowCount, 0);
});

test('administrador conserva los permisos actuales de consulta y no obtiene permiso de emisión', async () => {
  const cashierId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='mlopez'")).rows[0].id_usuario;
  const sale = await pool.query(
    "INSERT INTO venta(id_usuario,id_caja,total,estado) VALUES ($1,1,20.00,'PAGADA') RETURNING id_venta",
    [cashierId],
  );
  const receipt = await pool.query(
    "INSERT INTO comprobante(id_venta,tipo,serie,numero,monto_total,estado) VALUES ($1,'BOLETA','T001','00009998',20.00,'GENERADO') RETURNING id_comprobante",
    [sale.rows[0].id_venta],
  );

  assert.equal((await request(app).get('/api/comprobantes').set(auth(tokens.admin))).status, 200);
  assert.equal((await request(app).get(`/api/comprobantes/${receipt.rows[0].id_comprobante}`).set(auth(tokens.admin))).status, 200);
  const forbidden = await request(app).post('/api/comprobantes').set(auth(tokens.admin))
    .send({ saleId: sale.rows[0].id_venta, type: 'BOLETA', client: null });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.code, 'FORBIDDEN');
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM comprobante WHERE id_venta=$1', [sale.rows[0].id_venta])).rows[0].count, 1);
});

test('pago fallido puede reintentarse con la misma clave sin duplicar el pago', async () => {
  const sale = await createDraftSale();
  const key = '00000000-0000-4000-8000-000000000011';
  const paymentBody = { method: 'EFECTIVO', amount: sale.total, receivedAmount: sale.total };

  const failed = await withTransactionQueryFailure('INSERT INTO pago', () => request(app)
    .post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier)).set('Idempotency-Key', key).send(paymentBody));
  assert.equal(failed.status, 500);
  assert.equal((await pool.query('SELECT 1 FROM pago WHERE id_venta=$1', [sale.id])).rowCount, 0);

  const retried = await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', key).send(paymentBody);
  const repeated = await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', key).send(paymentBody);
  const conflictingReplay = await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', key).send({ ...paymentBody, amount: sale.total - 1 });
  assert.equal(retried.status, 201);
  assert.equal(repeated.status, 201);
  assert.equal(repeated.body.data.id, retried.body.data.id);
  assert.equal(conflictingReplay.status, 409);
  assert.equal(conflictingReplay.body.code, 'IDEMPOTENCY_KEY_REUSED');
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM pago WHERE id_venta=$1', [sale.id])).rows[0].count, 1);
  await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier)).expect(200);
});

test('un fallo del procesador inyectado no persiste el pago y puede reintentarse', async () => {
  const sale = await createDraftSale();
  const { paymentProcessor } = await import('../src/composition.js');
  const original = paymentProcessor.process;
  const key = '00000000-0000-4000-8000-000000000021';
  let calls = 0;
  try {
    paymentProcessor.process = async () => {
      calls += 1;
      throw Object.assign(new Error('Procesador temporalmente no disponible.'), {
        status: 503, code: 'PAYMENT_PROVIDER_UNAVAILABLE',
      });
    };
    const failed = await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
      .set('Idempotency-Key', key)
      .send({ method: 'EFECTIVO', amount: sale.total, receivedAmount: sale.total });
    assert.equal(failed.status, 503);
    assert.equal(failed.body.code, 'PAYMENT_PROVIDER_UNAVAILABLE');
    assert.equal((await pool.query('SELECT 1 FROM pago WHERE id_venta=$1', [sale.id])).rowCount, 0);
  } finally {
    paymentProcessor.process = original;
  }

  const retry = await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', key)
    .send({ method: 'EFECTIVO', amount: sale.total, receivedAmount: sale.total });
  assert.equal(calls, 1);
  assert.equal(retry.status, 201);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM pago WHERE id_venta=$1', [sale.id])).rows[0].count, 1);
  await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier)).expect(200);
});

test('fallo al confirmar revierte inventario y el reintento no duplica sus efectos', async () => {
  const sale = await createDraftSale();
  await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', '00000000-0000-4000-8000-000000000012')
    .send({ method: 'EFECTIVO', amount: sale.total, receivedAmount: sale.total }).expect(201);
  const before = (await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.rice])).rows[0].stock_actual;

  const failed = await withTransactionQueryFailure('UPDATE inventario SET stock_actual', () => request(app)
    .post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier)));
  assert.equal(failed.status, 500);
  assert.equal((await pool.query('SELECT estado FROM venta WHERE id_venta=$1', [sale.id])).rows[0].estado, 'EN_PROCESO');
  assert.equal((await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.rice])).rows[0].stock_actual, before);
  assert.equal((await pool.query("SELECT 1 FROM movimiento_inventario WHERE referencia=$1 AND tipo_movimiento='SALIDA_VENTA'", [`VENTA-${sale.id}`])).rowCount, 0);

  const confirmed = await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier));
  const repeated = await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier));
  assert.equal(confirmed.status, 200);
  assert.equal(repeated.status, 200);
  assert.equal(confirmed.body.data.status, 'PAGADA');
  assert.equal(repeated.body.data.status, 'PAGADA');
  assert.equal((await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.rice])).rows[0].stock_actual, before - 1);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM movimiento_inventario WHERE referencia=$1 AND tipo_movimiento='SALIDA_VENTA'", [`VENTA-${sale.id}`])).rows[0].count, 1);
});

test('fallo de emisión deja recuperar venta pagada y los reintentos no duplican comprobantes', async () => {
  const sale = await createDraftSale();
  await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', '00000000-0000-4000-8000-000000000013')
    .send({ method: 'EFECTIVO', amount: sale.total, receivedAmount: sale.total }).expect(201);
  await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier)).expect(200);

  const failed = await withTransactionQueryFailure('INSERT INTO comprobante', () => request(app).post('/api/comprobantes')
    .set(auth(tokens.cashier)).send({ saleId: sale.id, type: 'BOLETA', client: null }));
  assert.equal(failed.status, 500);
  assert.equal((await pool.query('SELECT 1 FROM comprobante WHERE id_venta=$1', [sale.id])).rowCount, 0);
  const recovered = await request(app).get(`/api/ventas/${sale.id}`).set(auth(tokens.cashier));
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.data.status, 'PAGADA');
  assert.equal(recovered.body.data.receipt, null);

  const issued = await request(app).post('/api/comprobantes').set(auth(tokens.cashier))
    .send({ saleId: sale.id, type: 'BOLETA', client: null });
  const repeated = await request(app).post('/api/comprobantes').set(auth(tokens.cashier))
    .send({ saleId: sale.id, type: 'BOLETA', client: null });
  assert.equal(issued.status, 201);
  assert.equal(repeated.status, 201);
  assert.equal(repeated.body.data.id_comprobante, issued.body.data.id_comprobante);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM comprobante WHERE id_venta=$1', [sale.id])).rows[0].count, 1);
  assert.ok((await request(app).get(`/api/ventas/${sale.id}`).set(auth(tokens.cashier))).body.data.receipt);
});

test('ventas con pagos aprobados no se pueden anular y la clave de pago es obligatoria', async () => {
  const sale = await createDraftSale();
  const missingKey = await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .send({ method: 'EFECTIVO', amount: sale.total, receivedAmount: sale.total });
  assert.equal(missingKey.status, 400);
  assert.equal(missingKey.body.code, 'IDEMPOTENCY_KEY_REQUIRED');
  assert.equal((await pool.query('SELECT 1 FROM pago WHERE id_venta=$1', [sale.id])).rowCount, 0);

  await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', '00000000-0000-4000-8000-000000000014')
    .send({ method: 'EFECTIVO', amount: sale.total, receivedAmount: sale.total }).expect(201);
  const cancelled = await request(app).post(`/api/ventas/${sale.id}/anular`).set(auth(tokens.cashier));
  assert.equal(cancelled.status, 409);
  assert.equal(cancelled.body.code, 'SALE_HAS_PAYMENT');
  assert.equal((await pool.query('SELECT estado FROM venta WHERE id_venta=$1', [sale.id])).rows[0].estado, 'EN_PROCESO');
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM pago WHERE id_venta=$1', [sale.id])).rows[0].count, 1);
  const editPaidSale = await request(app).post(`/api/ventas/${sale.id}/items`).set(auth(tokens.cashier))
    .send({ productId: ids.rice, quantity: 2 });
  assert.equal(editPaidSale.status, 409);
  assert.equal(editPaidSale.body.code, 'SALE_HAS_PAYMENT');
  assert.equal((await pool.query('SELECT total FROM venta WHERE id_venta=$1', [sale.id])).rows[0].total, sale.total);

  await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier)).expect(200);
  const cancelPaid = await request(app).post(`/api/ventas/${sale.id}/anular`).set(auth(tokens.cashier));
  assert.equal(cancelPaid.status, 409);
  assert.equal(cancelPaid.body.code, 'SALE_NOT_EDITABLE');
  assert.equal((await pool.query('SELECT estado FROM venta WHERE id_venta=$1', [sale.id])).rows[0].estado, 'PAGADA');
});

test('reintentar la creacion de una venta recupera el mismo borrador', async () => {
  const sale = await createDraftSale();
  const before = (await pool.query("SELECT count(*)::int AS count FROM venta WHERE id_usuario=(SELECT id_usuario FROM usuario WHERE usuario='mlopez') AND id_caja=1 AND estado='EN_PROCESO'")).rows[0].count;

  const repeated = await request(app).post('/api/ventas').set(auth(tokens.cashier)).set('Idempotency-Key', saleKey()).send({ cashRegisterId: 1 });
  assert.equal(repeated.status, 201);
  assert.equal(repeated.body.data.id, sale.id);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM venta WHERE id_usuario=(SELECT id_usuario FROM usuario WHERE usuario='mlopez') AND id_caja=1 AND estado='EN_PROCESO'")).rows[0].count, before);

  await request(app).post(`/api/ventas/${sale.id}/anular`).set(auth(tokens.cashier)).expect(200);
});

test('creación idempotente repite el resultado y rechaza reutilizar la clave con otro contenido', async () => {
  const sale = await createDraftSale();
  await request(app).post(`/api/ventas/${sale.id}/anular`).set(auth(tokens.cashier)).expect(200);
  const key = saleKey();
  const body = { cashRegisterId: 1 };
  const initial = await request(app).post('/api/ventas').set(auth(tokens.cashier)).set('Idempotency-Key', key).send(body);
  assert.equal(initial.status, 201);
  const salesBeforeReplay = (await pool.query('SELECT count(*)::int AS count FROM venta')).rows[0].count;

  const replay = await request(app).post('/api/ventas').set(auth(tokens.cashier)).set('Idempotency-Key', key).send(body);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.data.id, initial.body.data.id);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta')).rows[0].count, salesBeforeReplay);

  const conflict = await request(app).post('/api/ventas').set(auth(tokens.cashier)).set('Idempotency-Key', key).send({ cashRegisterId: 2 });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'IDEMPOTENCY_KEY_REUSED');
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta')).rows[0].count, salesBeforeReplay);
  await request(app).post(`/api/ventas/${initial.body.data.id}/anular`).set(auth(tokens.cashier)).expect(200);
});

test('creación idempotente requiere una clave UUID válida', async () => {
  const before = (await pool.query('SELECT count(*)::int AS count FROM venta')).rows[0].count;
  const missing = await request(app).post('/api/ventas').set(auth(tokens.cashier)).send({ cashRegisterId: 1 });
  assert.equal(missing.status, 400);
  const invalid = await request(app).post('/api/ventas').set(auth(tokens.cashier)).set('Idempotency-Key', 'invalid').send({ cashRegisterId: 1 });
  assert.equal(invalid.status, 400);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM venta')).rows[0].count, before);
});

test('fallo de almacenamiento de clave devuelve error genérico sin exponer SQL ni infraestructura', async () => {
  const response = await withTransactionQueryFailure('SELECT huella, id_venta FROM public.venta_idempotencia', () => request(app)
    .post('/api/ventas').set(auth(tokens.cashier)).set('Idempotency-Key', saleKey()).send({ cashRegisterId: 1 }));
  assert.equal(response.status, 500);
  assert.equal(response.body.code, 'INTERNAL_ERROR');
  assert.equal(response.body.message, 'Error interno del servidor.');
  assert.equal(JSON.stringify(response.body).includes('TEST_SIMULATED_FAILURE'), false);
  assert.equal(JSON.stringify(response.body).includes('venta_idempotencia'), false);
});

test('identificación de clientes valida DNI y autorización de rol, guarda consentimiento y maneja Scrall degradado', async () => {
  const { scrallRateLimiter } = await import('../src/services/scrall.service.js');
  scrallRateLimiter.reset();
  const invalid = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '123', consent: true });
  assert.equal(invalid.status, 422);
  // Desde 014 no hay roles sin acceso a clientes: sin sesión se rechaza.
  const forbidden = await request(app).post('/api/clientes/identificar').send({ dni: '12345678', consent: true });
  assert.equal(forbidden.status, 401);

  const originalFetch = globalThis.fetch;
  let scrallCalls = 0;
  try {
    globalThis.fetch = async (url, options = {}) => {
      if (String(url).endsWith('/auth/v1/user')) return originalFetch(url, options);
      scrallCalls += 1;
      return new Response(JSON.stringify({ message: 'found data', result: {
        nuDni: '12345678',
      } }), { status: 200 });
    };
    const noConsent = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '12345678', consent: false });
    assert.deepEqual(noConsent.body.data, { status: 'CONSENT_REQUIRED', message: noConsent.body.data.message, birthday: false, celebrated: false });
    assert.equal(scrallCalls, 0);
    const incomplete = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '12345678', consent: true });
    assert.equal(incomplete.status, 200);
    assert.deepEqual([incomplete.body.data.status, incomplete.body.data.birthday, incomplete.body.data.celebrated], ['SCRALL_INCOMPLETE', false, false]);
    assert.equal(scrallCalls, 1);
    scrallRateLimiter.reset();

    globalThis.fetch = async (url, options = {}) => {
      if (String(url).endsWith('/auth/v1/user')) return originalFetch(url, options);
      throw new Error('simulated Scrall unavailability');
    };
    const unavailable = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '87654321', consent: true });
    assert.equal(unavailable.body.data.status, 'SCRALL_UNAVAILABLE');
    assert.equal((await pool.query('SELECT 1 FROM cliente WHERE dni=$1', ['87654321'])).rowCount, 0);
    scrallRateLimiter.reset();

    globalThis.fetch = async (url, options = {}) => {
      if (String(url).endsWith('/auth/v1/user')) return originalFetch(url, options);
      return new Response(JSON.stringify({ message: 'unauthorized' }), { status: 401 });
    };
    const unauthorized = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '87654321', consent: true });
    assert.equal(unauthorized.status, 200, 'un 401 de Scrall no cierra la sesión del cajero');
    assert.equal(unauthorized.body.data.status, 'SCRALL_HTTP_ERROR');
  } finally { globalThis.fetch = originalFetch; scrallRateLimiter.reset(); }
});

test('identificación sin cupo por jornada: 100 consultas seguidas de un cajero y el cumpleaños se sigue felicitando', async () => {
  const { localDateInLima } = await import('../src/services/birthday.service.js');
  const { automatedIdentificationLimiter, AUTOMATION_PER_MINUTE } = await import('../src/middlewares/identificationLimits.js');
  const key = `user:${(await pool.query("SELECT id_usuario FROM usuario WHERE usuario='secondcashier'")).rows[0].id_usuario}`;
  automatedIdentificationLimiter.resetKey(key);
  const today = localDateInLima(new Date());
  const other = today.slice(5) === '02-17' ? '1991-02-18' : '1991-02-17';
  await pool.query(`INSERT INTO cliente(nombre,apellido,dni,fecha_nacimiento) VALUES ('Muchas','Consultas','46680001',$1), ('Cumple','Hoy','46680002',$2)`, [other, `1990-${today.slice(5)}`]);
  const consult = (dni, token = 'valid-secondcashier') => request(app).post('/api/clientes/identificar').set(auth(token)).send({ dni });
  try {
    for (let index = 1; index <= 100; index += 1) {
      const response = await consult('46680001');
      assert.deepEqual([response.status, response.body.data.status], [200, 'IDENTIFIED'], `consulta ${index}`);
    }
    const birthday = (await consult('46680002')).body.data;
    assert.deepEqual([birthday.customer.name, birthday.birthday, birthday.celebrated], ['Cumple Hoy', true, true]);
    assert.equal((await consult('123')).status, 422, 'el DNI se sigue validando');

    // Protección contra bots: el tope es por usuario y no afecta a otro cajero de la misma IP.
    let last;
    for (let index = 0; index <= AUTOMATION_PER_MINUTE - 101; index += 1) last = await consult('46680001');
    assert.deepEqual([last.status, last.body.code], [429, 'AUTOMATED_USE_DETECTED']);
    assert.equal((await consult('46680001', tokens.cashier)).status, 200);
  } finally {
    automatedIdentificationLimiter.resetKey(key);
    await pool.query('DELETE FROM felicitacion_cumpleanos WHERE id_cliente IN (SELECT id_cliente FROM cliente WHERE dni=$1)', ['46680002']);
    await pool.query("DELETE FROM cliente WHERE dni IN ('46680001','46680002')");
  }
});

test('identificación: los intentos sin sesión válida se limitan por IP; un administrador no puede usarla', async () => {
  const { rejectedIdentificationLimiter, REJECTED_PER_MINUTE } = await import('../src/middlewares/identificationLimits.js');
  const addresses = ['::ffff:127.0.0.1', '127.0.0.1', '::1'];
  const reset = () => addresses.forEach((address) => rejectedIdentificationLimiter.resetKey(address));
  const attempt = (token) => { const call = request(app).post('/api/clientes/identificar'); return (token ? call.set(auth(token)) : call).send({ dni: '46680009' }); };
  reset();
  try {
    assert.equal((await attempt(tokens.admin)).status, 403);
    for (let index = 1; index < REJECTED_PER_MINUTE; index += 1) assert.equal((await attempt()).status, 401);
    const blocked = await attempt();
    assert.deepEqual([blocked.status, blocked.body.code], [429, 'TOO_MANY_REJECTED_REQUESTS']);
  } finally { reset(); }
});

test('cliente local con fecha de nacimiento se felicita una sola vez sin consultar Scrall; otro cliente sí usa Scrall', async () => {
  const { localDateInLima } = await import('../src/services/birthday.service.js');
  const { scrallRateLimiter } = await import('../src/services/scrall.service.js');
  scrallRateLimiter.reset();
  const today = localDateInLima(new Date());
  const birthDate = `1995-${today.slice(5)}`;
  const local = (await pool.query(`INSERT INTO cliente(nombre,apellido,dni,fecha_nacimiento,tipo_cliente)
    VALUES ('Local','Cumpleañera','44556677',$1,'NATURAL') RETURNING id_cliente`, [birthDate])).rows[0].id_cliente;

  const originalFetch = globalThis.fetch;
  const scrallBodies = [];
  try {
    globalThis.fetch = async (url, options = {}) => {
      if (String(url).endsWith('/auth/v1/user')) return originalFetch(url, options);
      const { dni } = JSON.parse(options.body);
      scrallBodies.push(dni);
      return new Response(JSON.stringify({ message: 'found data', result: {
        nuDni: dni, preNombres: 'JOHN', apePaterno: 'SMITH', apeMaterno: '', feNacimiento: '1980-01-02',
      } }), { status: 200 });
    };
    const first = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '44556677' });
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.data, {
      status: 'IDENTIFIED', customer: { id: local, name: 'Local Cumpleañera', dni: '44556677' }, birthday: true, celebrated: true,
      loyalty: { purchases: 0, milestone: null, nextMilestone: { threshold: 500, title: 'Cliente más fiel', remaining: 500 }, celebrated: false, recognized: false },
    });
    const second = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '44556677', consent: true });
    assert.equal(second.body.data.birthday, true);
    // pg-mem devuelve rowCount=1 en ON CONFLICT DO NOTHING; celebrated=false en la
    // repetición se valida contra PostgreSQL 16 (tests/postgres/validate-birthday-concurrency.mjs).
    // Aquí se verifica que la restricción UNIQUE no deja duplicar el registro.
    assert.equal(scrallBodies.length, 0, 'el cliente local nunca llega a Scrall');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM felicitacion_cumpleanos WHERE id_cliente=$1', [local])).rows[0].n, 1);

    const other = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '33221100', consent: true });
    assert.deepEqual([other.body.data.status, other.body.data.customer.name, other.body.data.birthday], ['IDENTIFIED', 'JOHN SMITH', false]);
    assert.deepEqual(scrallBodies, ['33221100']);
    const stored = (await pool.query('SELECT nombre, apellido, datos_verificados FROM cliente WHERE dni=$1', ['33221100'])).rows[0];
    assert.deepEqual(stored, { nombre: 'JOHN', apellido: 'SMITH', datos_verificados: true });

    // Existente sin fecha: Scrall completa la fecha sin sobrescribir el nombre local.
    await pool.query(`INSERT INTO cliente(nombre,apellido,dni,tipo_cliente) VALUES ('Nombre Caja','Apellido Caja','22113300','NATURAL')`);
    const filled = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni: '22113300', consent: true });
    assert.equal(filled.body.data.customer.name, 'Nombre Caja Apellido Caja');
    const filledRow = (await pool.query('SELECT nombre, apellido, fecha_nacimiento FROM cliente WHERE dni=$1', ['22113300'])).rows[0];
    assert.deepEqual([filledRow.nombre, filledRow.apellido, new Date(filledRow.fecha_nacimiento).toISOString().slice(0, 10)], ['Nombre Caja', 'Apellido Caja', '1980-01-02']);
  } finally { globalThis.fetch = originalFetch; scrallRateLimiter.reset(); }
});

test('venta y comprobante continúan sin registrar datos del cliente cuando no autorizó el almacenamiento', async () => {
  const sale = await createDraftSale();
  const item = await request(app).post(`/api/ventas/${sale.id}/items`).set(auth(tokens.cashier)).send({ productId: ids.rice, quantity: 1 });
  assert.equal(item.status, 200);
  await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier))
    .set('Idempotency-Key', '00000000-0000-4000-8000-000000000091')
    .send({ method: 'EFECTIVO', amount: item.body.data.total, receivedAmount: item.body.data.total }).expect(201);
  await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier)).expect(200);
  const receipt = await request(app).post('/api/comprobantes').set(auth(tokens.cashier)).send({
    saleId: sale.id, type: 'BOLETA', client: { name: 'Cliente Ficticio', dni: '66554433' },
  });
  assert.equal(receipt.status, 201);
  assert.equal((await pool.query('SELECT 1 FROM cliente WHERE dni=$1', ['66554433'])).rowCount, 0);
});

async function paidSale({ customerId } = {}) {
  const sale = await createDraftSale();
  const paid = await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier)).set('Idempotency-Key', saleKey())
    .send({ method: 'EFECTIVO', amount: sale.total, receivedAmount: sale.total });
  assert.equal(paid.status, 201);
  const request_ = request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier));
  return customerId === undefined ? request_ : request_.send({ customerId });
}

test('POS asocia el cliente identificado al confirmar y el comprobante sin cliente lo conserva', async () => {
  const customer = (await pool.query(`INSERT INTO cliente(nombre,apellido,dni) VALUES ('Lucía','Asociada','41112222') RETURNING id_cliente`)).rows[0].id_cliente;
  const initial = await request(app).get(`/api/clientes/${customer}/fidelizacion`).set(auth(tokens.cashier));
  assert.equal(initial.status, 200);
  assert.deepEqual([initial.body.data.purchases, initial.body.data.goal, initial.body.data.remaining], [0, 500, 500]);

  const confirmed = await paidSale({ customerId: customer });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.data.status, 'PAGADA');
  assert.equal(confirmed.body.data.customerId, customer);
  const receipt = await request(app).post('/api/comprobantes').set(auth(tokens.cashier))
    .send({ saleId: confirmed.body.data.id, type: 'BOLETA', client: null });
  assert.equal(receipt.status, 201);
  assert.equal((await pool.query('SELECT id_cliente FROM venta WHERE id_venta=$1', [confirmed.body.data.id])).rows[0].id_cliente, customer);

  const loyalty = await request(app).get(`/api/clientes/${customer}/fidelizacion`).set(auth(tokens.cashier));
  assert.deepEqual([loyalty.body.data.purchases, loyalty.body.data.remaining, loyalty.body.data.reached, loyalty.body.data.realPurchases],
    [1, 499, false, 1]);

  // Un cliente inexistente no bloquea la venta; sin cuerpo (cliente anterior del POS) también confirma.
  const unknown = await paidSale({ customerId: 999999 });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body.data.customerId, null);
  const legacy = await paidSale();
  assert.equal(legacy.status, 200);
  assert.equal(legacy.body.data.customerId, null);
  const invalid = await request(app).post(`/api/ventas/${legacy.body.data.id}/confirmar`).set(auth(tokens.cashier)).send({ customerId: 'abc' });
  assert.equal(invalid.status, 422);
  assert.equal((await request(app).get('/api/clientes/999999/fidelizacion').set(auth(tokens.cashier))).status, 404);
  assert.equal((await request(app).get(`/api/clientes/${customer}/fidelizacion`)).status, 401);
});

test('reportes de análisis: cinco bloques sobre todos los registros, sin historial por consulta interactiva', async () => {
  const countReports = async () => (await pool.query('SELECT count(*)::int AS count FROM reporte')).rows[0].count;
  const batch = (await pool.query(`INSERT INTO lote_datos_demo(etiqueta,tipo,descripcion) VALUES ('PRUEBA-INTEGRACION','GENERADO','prueba') RETURNING id_lote_demo`)).rows[0].id_lote_demo;
  const demoSale = await paidSale();
  assert.equal(demoSale.status, 200);
  await pool.query('UPDATE venta SET id_lote_demo=$1 WHERE id_venta=$2', [batch, demoSale.body.data.id]);
  const before = await countReports();
  try {
    const get = (type, query = '') => request(app).get(`/api/reportes/${type}?from=2025-01-01${query}`).set(auth(tokens.admin));
    const all = await get('resumen');
    assert.equal(all.status, 200, JSON.stringify(all.body));
    // El resumen cuenta todas las ventas pagadas, incluida la que pertenece a un lote.
    const sql = (await pool.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(total),0) AS amount FROM venta WHERE estado='PAGADA'`)).rows[0];
    assert.equal(all.body.data.summary.transactions, sql.n, 'todas las ventas pagadas');
    assert.equal(Math.round(all.body.data.summary.revenue * 100), Math.round(Number(sql.amount) * 100));
    for (const key of ['notice', 'comparison']) assert.equal(key in all.body.data, false, `sin ${key} por procedencia`);
    assert.equal('dataset' in all.body.data.filters, false);
    // Un parámetro dataset heredado no cambia el resultado.
    const legacyParam = await get('resumen', '&dataset=real');
    assert.equal(legacyParam.body.data.summary.transactions, sql.n);
    assert.equal(all.body.data.projection.estimate, true);
    assert.equal(all.body.data.projection.revenue.status, 'insufficient_data', 'sin historia suficiente no se inventa una proyección');
    assert.ok(Array.isArray(all.body.data.rows));

    for (const granularity of ['day', 'week', 'month', 'year']) {
      const temporal = await get('temporal', `&granularity=${granularity}`);
      assert.equal(temporal.status, 200);
      const series = temporal.body.data.series;
      assert.ok(series.length >= 1);
      assert.equal(series.reduce((sum, period) => sum + period.transactions, 0), all.body.data.summary.transactions, `${granularity}: suma de periodos`);
      assert.ok(series.some((period) => period.empty), `${granularity}: incluye periodos sin ventas`);
    }
    for (const type of ['categorias', 'productos-analisis', 'demanda-inventario']) {
      const response = await get(type);
      assert.equal(response.status, 200, `${type}: ${JSON.stringify(response.body)}`);
      assert.ok(Array.isArray(response.body.data.rows) && response.body.data.rows.length > 0, type);
    }
    const products = await get('productos-analisis');
    const rice = products.body.data.rows.find((row) => row.id === ids.rice);
    const riceSql = (await pool.query(`SELECT COALESCE(SUM(d.subtotal),0) AS amount FROM detalle_venta d JOIN venta v ON v.id_venta=d.id_venta
      WHERE v.estado='PAGADA' AND d.id_producto=$1`, [ids.rice])).rows[0];
    assert.equal(Math.round(rice.revenue * 100), Math.round(Number(riceSql.amount) * 100), 'el importe del producto incluye todas sus ventas');
    assert.equal('demoRevenue' in rice || 'realRevenue' in rice, false);
    assert.equal(rice.abc, 'A');

    for (const [query, code] of [['&granularity=hour', 'INVALID_ANALYTICS_FILTER']]) {
      const rejected = await get('temporal', query);
      assert.equal(rejected.status, 422);
      assert.equal(rejected.body.code, code);
    }
    const early = await request(app).get('/api/reportes/resumen?from=2024-12-31').set(auth(tokens.admin));
    assert.deepEqual([early.status, early.body.code], [422, 'INVALID_DATE_FILTER']);
    const future = await request(app).get('/api/reportes/resumen?to=2999-01-01').set(auth(tokens.admin));
    assert.deepEqual([future.status, future.body.code], [422, 'INVALID_DATE_FILTER']);
    assert.equal((await request(app).get('/api/reportes/resumen').set(auth(tokens.cashier))).status, 403);
    assert.equal(await countReports(), before, 'las consultas interactivas de análisis no registran historial');

    const { env } = await import('../src/config/env.js');
    const previous = env.features.reportExport;
    env.features.reportExport = true;
    try {
      const exported = await request(app).get('/api/reportes/productos-analisis/export').set(auth(tokens.admin));
      assert.equal(exported.status, 200);
      assert.match(exported.text, /abc/);
      assert.equal(await countReports(), before + 1, 'la exportación registra una sola fila');
    } finally {
      env.features.reportExport = previous;
    }
    // Los reportes originales mantienen su contrato y también cuentan todas las ventas.
    const legacy = await request(app).get('/api/reportes/ventas?from=2025-01-01').set(auth(tokens.admin));
    assert.equal(legacy.status, 200);
    assert.deepEqual(Object.keys(legacy.body.data).sort(), ['generatedAt', 'rows', 'type']);
    assert.equal(legacy.body.data.rows.reduce((sum, row) => sum + Number(row.transactions), 0), sql.n);
  } finally {
    await pool.query('UPDATE venta SET id_lote_demo=NULL WHERE id_lote_demo=$1', [batch]);
    await pool.query('DELETE FROM lote_datos_demo WHERE id_lote_demo=$1', [batch]);
  }
});

test('clientes: alta con consentimiento, historial de dos años, contador anual por año comercial y edición protegida', async () => {
  const currentYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric' }).format(new Date()));
  const previousYear = currentYear - 1;
  const create = (body, token = tokens.cashier) => request(app).post('/api/clientes').set(auth(token)).send(body);
  const noConsent = await create({ name: 'Rosa', surname: 'Historial Uno', dni: '45556667' });
  assert.deepEqual([noConsent.status, noConsent.body.code], [422, 'CONSENT_REQUIRED']);
  const created = await create({ name: 'Rosa', surname: 'Historial Uno', dni: '45556667', phone: '999888777', birthDate: '1991-04-20', consent: true });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const customerId = created.body.data.id;
  assert.equal(created.body.data.stats.purchases, 0);
  assert.equal((await create({ name: 'Otra', dni: '45556667', consent: true })).body.code, 'CUSTOMER_DUPLICATE');
  assert.equal((await create({ name: 'Mala', dni: '123', consent: true })).status, 422);
  assert.equal((await request(app).get('/api/clientes')).status, 401);

  // Una compra del año en curso y otra del año anterior (historial de dos años).
  const current = await paidSale({ customerId });
  const old = await paidSale({ customerId });
  assert.equal(current.status, 200);
  assert.equal(old.status, 200);
  await pool.query(`UPDATE venta SET fecha_hora=$1 WHERE id_venta=$2`, [`${previousYear}-06-15 17:00:00`, old.body.data.id]);
  const anulada = await createDraftSale();
  await request(app).post(`/api/ventas/${anulada.id}/anular`).set(auth(tokens.cashier));
  await pool.query('UPDATE venta SET id_cliente=$1 WHERE id_venta=$2', [customerId, anulada.id]);

  const sql = (await pool.query(`SELECT COUNT(*)::int AS n, SUM(total) AS amount FROM venta WHERE id_cliente=$1 AND estado='PAGADA'`, [customerId])).rows[0];
  const listed = await request(app).get('/api/clientes?q=45556667').set(auth(tokens.admin));
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.data.total, 1);
  const row = listed.body.data.rows[0];
  assert.deepEqual([row.stats.purchases, row.stats.amount, row.stats.yearPurchases], [sql.n, Number(sql.amount), 1], 'totales iguales a SQL; el contador solo cuenta el año en curso');
  assert.equal(row.demo, false);

  const detail = await request(app).get(`/api/clientes/${customerId}`).set(auth(tokens.cashier));
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.deepEqual(detail.body.data.years.map((entry) => [entry.year, entry.purchases]), [[previousYear, 1], [currentYear, 1]]);
  assert.deepEqual([detail.body.data.loyalty.year, detail.body.data.loyalty.purchases, detail.body.data.loyalty.goal], [currentYear, 1, 500]);
  assert.equal(detail.body.data.stats.purchases, 2, 'el historial anterior se conserva');
  assert.equal(detail.body.data.birthDate, '1991-04-20');

  const all = await request(app).get(`/api/clientes/${customerId}/compras`).set(auth(tokens.cashier));
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.deepEqual([all.body.data.total, all.body.data.paid], [3, 2], 'incluye la anulada en el historial, no en los totales pagados');
  const lastYear = await request(app).get(`/api/clientes/${customerId}/compras?year=${previousYear}`).set(auth(tokens.cashier));
  assert.equal(lastYear.body.data.total, 1);
  const purchase = lastYear.body.data.rows[0];
  assert.deepEqual([purchase.id, purchase.items, purchase.status, purchase.paymentMethods], [old.body.data.id, 1, 'PAGADA', 'EFECTIVO']);
  assert.equal((await request(app).get(`/api/clientes/${customerId}/compras?from=2026-02-30`).set(auth(tokens.cashier))).status, 422);

  const updated = await request(app).put(`/api/clientes/${customerId}`).set(auth(tokens.admin)).send({ phone: '911222333', status: 'ACTIVO' });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.phone, '911222333');
  assert.equal(updated.body.data.dni, '45556667', 'la edición no cambia datos no enviados');
  assert.ok((await pool.query(`SELECT 1 FROM auditoria WHERE accion IN ('CLIENTE_CREADO','CLIENTE_ACTUALIZADO')`)).rowCount >= 2);

  const batch = (await pool.query(`INSERT INTO lote_datos_demo(etiqueta,tipo,descripcion) VALUES ('PRUEBA-CLIENTES','GENERADO','prueba') RETURNING id_lote_demo`)).rows[0].id_lote_demo;
  const demo = (await pool.query(`INSERT INTO cliente(nombre,apellido,dni,id_lote_demo) VALUES ('Demo','Cliente Prueba','45556668',$1) RETURNING id_cliente`, [batch])).rows[0].id_cliente;
  const demoEdit = await request(app).put(`/api/clientes/${demo}`).set(auth(tokens.admin)).send({ phone: '900000000' });
  assert.deepEqual([demoEdit.status, demoEdit.body.code], [409, 'DEMO_READ_ONLY']);
  const demoOnly = await request(app).get('/api/clientes?dataset=demo&q=4555666').set(auth(tokens.admin));
  assert.deepEqual(demoOnly.body.data.rows.map((entry) => [entry.id, entry.demo]), [[demo, true]]);
  const realOnly = await request(app).get('/api/clientes?dataset=real&q=4555666').set(auth(tokens.admin));
  assert.deepEqual(realOnly.body.data.rows.map((entry) => entry.id), [customerId]);
  await pool.query('DELETE FROM cliente WHERE id_cliente=$1', [demo]);
  await pool.query('DELETE FROM lote_datos_demo WHERE id_lote_demo=$1', [batch]);
});

test('ajuste DEMO: suma solo al contador anual del cliente indicado, sin crear ventas ni duplicarse', async () => {
  const { registerDemoAdjustment } = await import('../scripts/demo-purchase-adjustment.js');
  const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric' }).format(new Date()));
  const addCustomer = async (dni) => (await pool.query(`INSERT INTO cliente(nombre,apellido,dni) VALUES ('Ajuste','Demo',$1) RETURNING id_cliente`, [dni])).rows[0].id_cliente;
  const customerId = await addCustomer('46660001');
  const otherId = await addCustomer('46660002');
  assert.equal((await paidSale({ customerId })).status, 200);
  const get = async (path) => (await request(app).get(path).set(auth(tokens.admin))).body.data;
  const snapshot = async () => {
    const counts = {};
    for (const table of ['venta', 'detalle_venta', 'pago', 'comprobante', 'movimiento_inventario', 'inventario', 'cierre_caja']) counts[table] = (await pool.query(`SELECT * FROM ${table}`)).rows;
    return JSON.stringify(counts);
  };
  const reports = async () => JSON.stringify((await get('/api/reportes/ventas')).rows);
  const [tablesBefore, reportsBefore, detailBefore] = [await snapshot(), await reports(), await get(`/api/clientes/${customerId}`)];
  const input = { customerId, dni: '46660001', year, quantity: 406, date: '2026-12-15', reason: 'DEMO/FICTICIO: prueba' };

  await assert.rejects(registerDemoAdjustment(pool, { ...input, dni: '46660002' }), /no corresponden/);
  assert.equal((await registerDemoAdjustment(pool, input)).created, true);
  assert.equal((await registerDemoAdjustment(pool, input)).created, false, 'repetirlo no duplica');
  await assert.rejects(registerDemoAdjustment(pool, { ...input, quantity: 10 }), /Ya existe/);
  // Un ajuste de otro año no altera el contador actual.
  await registerDemoAdjustment(pool, { ...input, year: year - 1, quantity: 7 });

  const detail = await get(`/api/clientes/${customerId}`);
  assert.deepEqual([detail.stats.yearPurchases, detail.stats.yearRegisteredPurchases, detail.stats.yearDemoAdjustment, detail.loyalty.purchases], [407, 1, 406, 407]);
  assert.deepEqual([detail.stats.purchases, detail.stats.amount, detail.years], [detailBefore.stats.purchases, detailBefore.stats.amount, detailBefore.years], 'los datos reales no cambian');
  const listed = await get('/api/clientes?q=4666000&sort=year');
  assert.equal(listed.total, 2);
  assert.deepEqual(listed.rows.map((row) => [row.id, row.stats.yearPurchases]), [[customerId, 407], [otherId, 0]]);
  const counter = (await request(app).get(`/api/clientes/${customerId}/fidelizacion`).set(auth(tokens.cashier))).body.data;
  assert.deepEqual([counter.purchases, counter.realPurchases, counter.demoAdjustment], [407, 1, 406]);
  assert.equal(await snapshot(), tablesBefore, 'ventas, pagos, caja y stock intactos');
  assert.equal(await reports(), reportsBefore, 'el reporte financiero no cambia');
});

test('fidelidad 93 reales + 406 DEMO: listado, ficha y POS dan 499; solo una venta pagada llega a 500 y celebra una vez', async () => {
  const { registerDemoAdjustment } = await import('../scripts/demo-purchase-adjustment.js');
  const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric' }).format(new Date()));
  const addCustomer = async (dni) => (await pool.query(`INSERT INTO cliente(nombre,apellido,dni,fecha_nacimiento) VALUES ('Meta','Quinientos',$1,$2) RETURNING id_cliente`,
    [dni, new Date().getUTCMonth() === 1 ? '1991-08-20' : '1991-02-17'])).rows[0].id_cliente;
  const customerId = await addCustomer('46670001');
  const plainId = await addCustomer('46670002');
  const cashierId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='mlopez'")).rows[0].id_usuario;
  const insertSales = (id, count, status = 'PAGADA') => pool.query(`INSERT INTO venta(id_usuario,id_caja,id_cliente,total,estado,fecha_hora) VALUES ${
    Array.from({ length: count }, (_, index) => `(${cashierId},1,${id},10.00,'${status}','${year}-03-01 15:00:00'::timestamp + interval '${index} minutes')`).join(',')}`);
  const admin = async (path) => (await request(app).get(path).set(auth(tokens.admin))).body.data;
  const consult = async (dni = '46670001') => (await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni })).body.data.loyalty;
  const totals = async () => {
    const [detail, list, pos] = [await admin(`/api/clientes/${customerId}`), await admin('/api/clientes?q=46670001'), await consult()];
    return { list: list.rows[0].stats.yearPurchases, detail: detail.loyalty.purchases, pos: pos.purchases, celebrated: pos.celebrated, registered: pos.registeredPurchases, demo: pos.demoAdjustment };
  };
  const all = (value, registered, celebrated) => ({ list: value, detail: value, pos: value, celebrated, registered, demo: 406 });
  try {
    await insertSales(customerId, 93);
    await insertSales(plainId, 2);
    await registerDemoAdjustment(pool, { customerId, dni: '46670001', year, quantity: 406, date: `${year}-12-15`, reason: 'DEMO/FICTICIO: prueba' });
    assert.deepEqual(await totals(), all(499, 93, false));

    // Ventas anuladas o sin terminar: no cuentan ni celebran.
    await insertSales(customerId, 1, 'ANULADA');
    await insertSales(customerId, 1, 'EN_PROCESO');
    assert.deepEqual(await totals(), all(499, 93, false));

    // Venta real completa por la API: 500 y una sola celebración.
    assert.equal((await paidSale({ customerId })).status, 200);
    assert.deepEqual(await totals(), all(500, 94, true));
    assert.deepEqual(await totals(), all(500, 94, false), 'recargar o volver a consultar no la repite');
    assert.equal((await paidSale({ customerId })).status, 200);
    assert.deepEqual(await totals(), all(501, 95, false), 'las compras siguientes suman sin repetirla');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM reconocimiento_fidelidad WHERE id_cliente=$1', [customerId])).rows[0].n, 1);

    // Historial e importe: solo ventas reales. Cliente sin ajuste: sin cambios ni campos DEMO.
    const history = await admin(`/api/clientes/${customerId}/compras`);
    assert.equal(history.paid, 95);
    const plain = await consult('46670002');
    assert.equal(plain.purchases, 2);
    assert.equal('demoAdjustment' in plain, false);
    assert.equal((await admin(`/api/clientes/${plainId}`)).stats.yearPurchases, 2);
  } finally {
    await pool.query('DELETE FROM reconocimiento_fidelidad WHERE id_cliente=$1', [customerId]);
    await pool.query('UPDATE venta SET id_cliente=NULL WHERE id_cliente IN ($1,$2)', [customerId, plainId]);
    await pool.query("DELETE FROM venta WHERE id_cliente IS NULL AND fecha_hora >= $1::timestamp AND fecha_hora < $2::timestamp AND total = 10.00", [`${year}-03-01 00:00:00`, `${year}-03-02 00:00:00`]);
    await pool.query('DELETE FROM ajuste_compras_demo WHERE id_cliente=$1', [customerId]);
  }
});

test('historial de ventas: filtros, detalle con cliente, alcance por cajero y separación DEMO', async () => {
  const customerId = (await pool.query(`INSERT INTO cliente(nombre,apellido,dni) VALUES ('Mario','Historial Dos','47778889') RETURNING id_cliente`)).rows[0].id_cliente;
  const sale = await paidSale({ customerId });
  assert.equal(sale.status, 200);
  const saleId = sale.body.data.id;

  const mine = await request(app).get(`/api/ventas/historial?customerId=${customerId}`).set(auth(tokens.cashier));
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal(mine.body.data.total, 1);
  assert.deepEqual([mine.body.data.rows[0].id, mine.body.data.rows[0].customer.id, mine.body.data.rows[0].paymentMethods], [saleId, customerId, 'EFECTIVO']);
  const byId = await request(app).get(`/api/ventas/historial?q=${saleId}`).set(auth(tokens.admin));
  assert.ok(byId.body.data.rows.some((row) => row.id === saleId));
  const byName = await request(app).get('/api/ventas/historial?q=Historial%20Dos').set(auth(tokens.admin));
  assert.deepEqual(byName.body.data.rows.map((row) => row.id), [saleId]);
  const other = await request(app).get(`/api/ventas/historial?customerId=${customerId}`).set(auth(tokens.secondCashier));
  assert.equal(other.status, 200);
  assert.equal(other.body.data.total, 0, 'otro cajero no ve las ventas ajenas');
  assert.equal((await request(app).get(`/api/ventas/historial/${saleId}`).set(auth(tokens.secondCashier))).status, 404);

  const detail = await request(app).get(`/api/ventas/historial/${saleId}`).set(auth(tokens.admin));
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.data.customer.id, customerId);
  assert.equal(detail.body.data.items.length, 1);
  assert.equal(detail.body.data.payments[0].method, 'EFECTIVO');
  assert.equal(detail.body.data.demo, false);

  const sqlPaid = (await pool.query(`SELECT COUNT(*)::int AS n FROM venta WHERE estado='PAGADA' AND id_lote_demo IS NULL`)).rows[0].n;
  const paidReal = await request(app).get('/api/ventas/historial?status=PAGADA&limit=1').set(auth(tokens.admin));
  assert.equal(paidReal.body.data.total, sqlPaid);
  const demo = await request(app).get('/api/ventas/historial?dataset=demo').set(auth(tokens.admin));
  assert.ok(demo.body.data.rows.every((row) => row.demo));
  assert.equal((await request(app).get('/api/ventas/historial?dataset=otro').set(auth(tokens.admin))).status, 422);
  assert.equal((await request(app).get('/api/ventas/historial')).status, 401);
});

test('exportación de análisis indica el periodo en el nombre del archivo', async () => {
  const { env } = await import('../src/config/env.js');
  const previous = env.features.reportExport;
  env.features.reportExport = true;
  try {
    const summary = await request(app).get('/api/reportes/resumen/export?from=2025-01-01').set(auth(tokens.admin));
    assert.equal(summary.status, 200);
    assert.match(summary.headers['content-disposition'], /reporte-resumen-2025-01-01_\d{4}-\d{2}-\d{2}\.csv/);
    assert.doesNotMatch(summary.headers['content-disposition'], /DEMO|real/);
    const legacy = await request(app).get('/api/reportes/ventas/export').set(auth(tokens.admin));
    assert.match(legacy.headers['content-disposition'], /reporte-ventas\.csv/);
  } finally {
    env.features.reportExport = previous;
  }
});

test('comparación interanual: día en curso frente al mismo día del año anterior, sin base y fechas inválidas', async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const previousDate = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const current = await paidSale();
  const old = await paidSale();
  assert.equal(current.status, 200);
  await pool.query('UPDATE venta SET fecha_hora=$1 WHERE id_venta=$2', [`${previousDate} 17:00:00`, old.body.data.id]);
  const dayTotals = async (day) => (await pool.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(total),0) AS amount FROM venta
    WHERE estado='PAGADA' AND fecha_hora >= $1::timestamp AND fecha_hora < $2::timestamp`,
  [`${day} 05:00:00`, `${new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)} 05:00:00`])).rows[0];
  const before = (await pool.query('SELECT count(*)::int AS n FROM reporte')).rows[0].n;

  const response = await request(app).get('/api/reportes/interanual').set(auth(tokens.admin));
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const data = response.body.data;
  const [a, b] = [await dayTotals(today), await dayTotals(previousDate)];
  assert.deepEqual([data.current.date, data.previous.date, data.current.status], [today, previousDate, 'in_progress']);
  assert.deepEqual([data.current.transactions, data.previous.transactions], [a.n, b.n]);
  assert.equal(Math.round(data.comparison.difference * 100), Math.round((Number(a.amount) - Number(b.amount)) * 100));
  assert.equal(data.comparison.partial, true);
  assert.ok(data.sameTime && /^\d{2}:\d{2}$/.test(data.sameTime.until));
  assert.ok(data.notes[0].startsWith('Comparación parcial'));
  assert.equal(data.hourly.length, 24);

  const early = await request(app).get('/api/reportes/interanual?date=2025-01-02').set(auth(tokens.admin));
  assert.equal(early.status, 200);
  assert.deepEqual([early.body.data.previous.date, early.body.data.previous.status, early.body.data.previous.revenue], ['2024-01-02', 'no_history', 0]);
  assert.equal(early.body.data.comparison.variation, null, 'sin base: no se calcula porcentaje');
  for (const query of ['?date=2026-02-30', '?date=2024-12-31', '?date=2999-01-01']) {
    const rejected = await request(app).get(`/api/reportes/interanual${query}`).set(auth(tokens.admin));
    assert.deepEqual([rejected.status, rejected.body.code], [422, 'INVALID_DATE_FILTER'], query);
  }
  assert.equal((await request(app).get('/api/reportes/interanual').set(auth(tokens.cashier))).status, 403, 'mismos permisos que los reportes');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM reporte')).rows[0].n, before, 'consulta interactiva sin historial');
});

test('panel principal: refleja de inmediato una venta confirmada y un movimiento de inventario (sin caché)', async () => {
  const summary = async () => {
    const response = await request(app).get('/api/dashboard/resumen').set(auth(tokens.admin));
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.headers['cache-control'] ?? null, null, 'sin directivas de caché que permitan reutilizar datos antiguos');
    return response.body.data;
  };
  const before = await summary();
  const sale = await paidSale();
  assert.equal(sale.status, 200);
  const afterSale = await summary();
  assert.equal(afterSale.transactions, before.transactions + 1, 'la venta confirmada se cuenta al instante');
  assert.equal(Math.round(afterSale.salesToday * 100), Math.round((before.salesToday + Number(sale.body.data.total)) * 100));

  const stock = (await pool.query('SELECT i.stock_actual AS stock, i.stock_minimo AS minimum FROM inventario i WHERE i.id_producto=$1', [ids.rice])).rows[0];
  const pendingBefore = (await pool.query(`SELECT count(*)::int AS n FROM alerta_stock WHERE estado='PENDIENTE'`)).rows[0].n;
  const quantity = Math.max(1, Number(stock.stock) - Number(stock.minimum));
  const movement = await request(app).post('/api/inventario/movimientos').set(auth(tokens.admin))
    .send({ productId: ids.rice, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity, reason: 'Conteo físico (prueba de indicadores)' });
  assert.equal(movement.status, 201, JSON.stringify(movement.body));
  const pendingAfter = (await pool.query(`SELECT count(*)::int AS n FROM alerta_stock WHERE estado='PENDIENTE'`)).rows[0].n;
  const afterMovement = await summary();
  assert.equal(afterMovement.activeAlerts, pendingAfter, 'alertas activas = alertas pendientes en la base');
  assert.ok(pendingAfter >= pendingBefore);
});

test('fidelidad desde «Consultar cliente»: 500 compras pagadas celebran el hito una vez; el cumpleaños tiene prioridad; sin Scrall', async () => {
  const { localDateInLima } = await import('../src/services/birthday.service.js');
  const today = localDateInLima(new Date());
  const otherDay = today.slice(5) === '02-17' ? '1991-02-18' : '1991-02-17';
  const cashierId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='mlopez'")).rows[0].id_usuario;
  const loyal = (await pool.query(`INSERT INTO cliente(nombre,apellido,dni,fecha_nacimiento,tipo_cliente)
    VALUES ('Fiel','Prueba','61500500',$1,'NATURAL') RETURNING id_cliente`, [otherDay])).rows[0].id_cliente;
  const birthdayLoyal = (await pool.query(`INSERT INTO cliente(nombre,apellido,dni,fecha_nacimiento,tipo_cliente)
    VALUES ('Cumple','Fiel','61500636',$1,'NATURAL') RETURNING id_cliente`, [`1990-${today.slice(5)}`])).rows[0].id_cliente;
  const insertSales = async (customerId, count, estado = 'PAGADA') => {
    const values = Array.from({ length: count }, (_, index) => `(${cashierId},1,${customerId},10.00,'${estado}','2025-06-01 15:00:00'::timestamp + interval '${index} minutes')`);
    await pool.query(`INSERT INTO venta(id_usuario,id_caja,id_cliente,total,estado,fecha_hora) VALUES ${values.join(',')}`);
  };
  const salesBefore = (await pool.query('SELECT count(*)::int AS n FROM venta')).rows[0].n;
  await insertSales(loyal, 499);
  await insertSales(loyal, 3, 'ANULADA');
  await insertSales(birthdayLoyal, 636);

  const originalFetch = globalThis.fetch;
  const external = [];
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/auth/v1/user')) return originalFetch(url, options);
    external.push(String(url));
    throw new Error('no debe consultarse Scrall');
  };
  const consult = async (dni) => {
    const response = await request(app).post('/api/clientes/identificar').set(auth(tokens.cashier)).send({ dni });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };
  try {
    const below = await consult('61500500');
    assert.deepEqual([below.birthday, below.loyalty.purchases, below.loyalty.milestone, below.loyalty.celebrated], [false, 499, null, false],
      'las ventas anuladas no cuentan; 499 → sin celebración');
    assert.equal(below.loyalty.nextMilestone.remaining, 1);

    // La compra pagada número 500 activa el hito en la siguiente consulta.
    await insertSales(loyal, 1);
    const reached = await consult('61500500');
    assert.deepEqual([reached.birthday, reached.loyalty.purchases, reached.loyalty.milestone, reached.loyalty.celebrated],
      [false, 500, { threshold: 500, title: 'Cliente más fiel' }, true]);
    const stored = (await pool.query('SELECT hito, compras_al_reconocer FROM reconocimiento_fidelidad WHERE id_cliente=$1', [loyal])).rows;
    assert.deepEqual(stored, [{ hito: 500, compras_al_reconocer: 500 }]);
    const again = await consult('61500500');
    assert.equal(again.loyalty.recognized, true);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM reconocimiento_fidelidad WHERE id_cliente=$1', [loyal])).rows[0].n, 1,
      'la consulta repetida no duplica el reconocimiento');

    const birthday = await consult('61500636');
    assert.deepEqual([birthday.birthday, birthday.celebrated, birthday.loyalty.purchases, birthday.loyalty.milestone.threshold, birthday.loyalty.celebrated],
      [true, true, 636, 500, false], 'cumpleaños con 636 compras: solo cumpleaños');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM reconocimiento_fidelidad WHERE id_cliente=$1', [birthdayLoyal])).rows[0].n, 0);
    assert.deepEqual(external, [], 'clientes locales con fecha de nacimiento: ninguna petición a Scrall');
  } finally {
    globalThis.fetch = originalFetch;
    await pool.query('DELETE FROM reconocimiento_fidelidad WHERE id_cliente IN ($1,$2)', [loyal, birthdayLoyal]);
    await pool.query('DELETE FROM felicitacion_cumpleanos WHERE id_cliente IN ($1,$2)', [loyal, birthdayLoyal]);
    await pool.query('DELETE FROM venta WHERE id_cliente IN ($1,$2)', [loyal, birthdayLoyal]);
    await pool.query('DELETE FROM cliente WHERE id_cliente IN ($1,$2)', [loyal, birthdayLoyal]);
  }
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM venta')).rows[0].n, salesBefore);
});

test('eliminar venta (administrador): eliminación lógica en 5 minutos, stock repuesto, sin duplicados ni acceso del cajero', async () => {
  const { getShiftSummary } = await import('../src/services/cash.service.js');
  const customer = (await pool.query(`INSERT INTO cliente(nombre,apellido,dni) VALUES ('Elena','Eliminable','41119999') RETURNING id_cliente`)).rows[0].id_cliente;
  const stockBefore = (await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.rice])).rows[0].stock_actual;
  const confirmed = await paidSale({ customerId: customer });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const saleId = confirmed.body.data.id;
  const total = Number(confirmed.body.data.total);
  const receipt = await request(app).post('/api/comprobantes').set(auth(tokens.cashier)).send({ saleId, type: 'BOLETA', client: null });
  assert.equal(receipt.status, 201);
  const cashierId = (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='mlopez'")).rows[0].id_usuario;
  const shiftId = (await pool.query("SELECT id_cierre FROM cierre_caja WHERE id_caja=1 AND id_usuario=$1 AND estado='ABIERTA'", [cashierId])).rows[0].id_cierre;
  const expectedBefore = (await getShiftSummary(shiftId)).expectedCash;
  const dashboardBefore = (await request(app).get('/api/dashboard/resumen').set(auth(tokens.admin))).body.data;
  const purchasesBefore = (await request(app).get(`/api/clientes/${customer}/compras`).set(auth(tokens.admin))).body.data;
  assert.equal(purchasesBefore.total, 1);

  // Detalle: el administrador recibe el plazo; el cajero no.
  const adminDetail = await request(app).get(`/api/ventas/historial/${saleId}`).set(auth(tokens.admin));
  assert.equal(adminDetail.status, 200);
  assert.equal(adminDetail.body.data.deletion.allowed, true, JSON.stringify(adminDetail.body.data.deletion));
  assert.ok(adminDetail.body.data.deletion.secondsLeft > 280 && adminDetail.body.data.deletion.secondsLeft <= 300, JSON.stringify(adminDetail.body.data.deletion));
  const cashierDetail = await request(app).get(`/api/ventas/historial/${saleId}`).set(auth(tokens.cashier));
  assert.equal(cashierDetail.status, 200);
  assert.equal(cashierDetail.body.data.deletion, undefined);

  // Solo el administrador puede eliminar.
  for (const token of [tokens.cashier, tokens.warehouse, tokens.inventory]) {
    const denied = await request(app).delete(`/api/ventas/historial/${saleId}`).set(auth(token));
    assert.equal(denied.status, 403);
  }
  assert.equal((await request(app).delete(`/api/ventas/historial/${saleId}`)).status, 401);

  const deleted = await request(app).delete(`/api/ventas/historial/${saleId}`).set(auth(tokens.admin));
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.deepEqual([deleted.body.data.status, deleted.body.data.restored], ['ELIMINADA', [{ productId: ids.rice, quantity: 1, stock: stockBefore }]]);
  const again = await request(app).delete(`/api/ventas/historial/${saleId}`).set(auth(tokens.admin));
  assert.deepEqual([again.status, again.body.code], [409, 'SALE_ALREADY_DELETED'], 'no hay eliminaciones duplicadas');

  // Integridad y trazabilidad: nada se borra físicamente; el stock vuelve con un movimiento compensatorio.
  assert.equal((await pool.query('SELECT estado FROM venta WHERE id_venta=$1', [saleId])).rows[0].estado, 'ANULADA');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM detalle_venta WHERE id_venta=$1', [saleId])).rows[0].n, 1);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM pago WHERE id_venta=$1 AND estado='APROBADO'", [saleId])).rows[0].n, 1);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM comprobante WHERE id_venta=$1', [saleId])).rows[0].n, 1);
  assert.equal((await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.rice])).rows[0].stock_actual, stockBefore);
  const movements = (await pool.query('SELECT tipo_movimiento, cantidad FROM movimiento_inventario WHERE referencia=$1 ORDER BY id_movimiento', [`VENTA-${saleId}`])).rows;
  assert.deepEqual(movements, [{ tipo_movimiento: 'SALIDA_VENTA', cantidad: 1 }, { tipo_movimiento: 'INGRESO', cantidad: 1 }]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM auditoria WHERE accion='VENTA_ELIMINADA' AND descripcion LIKE $1", [`Venta ${saleId} eliminada%`])).rows[0].n, 1);

  // Historial, estadísticas, caja y compras del cliente ya no la incluyen.
  const listed = await request(app).get(`/api/ventas/historial?q=${saleId}&dataset=all`).set(auth(tokens.admin));
  assert.equal(listed.body.data.rows.some((row) => row.id === saleId), false);
  assert.equal((await request(app).get(`/api/ventas/historial/${saleId}`).set(auth(tokens.admin))).status, 404);
  // pg-mem no ejecuta el filtro por cliente con dataset=all («lookups on joins»); la venta es
  // real, así que dataset=real verifica lo mismo. dataset=all se valida en PostgreSQL 16:
  // tests/postgres/validate-sale-deletion.mjs (sección 2b).
  const byCustomer = await request(app).get(`/api/ventas/historial?customerId=${customer}`).set(auth(tokens.admin));
  assert.equal(byCustomer.status, 200, JSON.stringify(byCustomer.body));
  assert.equal(byCustomer.body.data.total, 0);
  const purchasesAfter = (await request(app).get(`/api/clientes/${customer}/compras`).set(auth(tokens.admin))).body.data;
  assert.deepEqual([purchasesAfter.total, purchasesAfter.paid], [0, 0]);
  const loyalty = (await request(app).get(`/api/clientes/${customer}/fidelizacion`).set(auth(tokens.cashier))).body.data;
  assert.equal(loyalty.purchases, 0, 'el contador de compras del cliente baja');
  const dashboardAfter = (await request(app).get('/api/dashboard/resumen').set(auth(tokens.admin))).body.data;
  assert.equal(dashboardAfter.transactions, dashboardBefore.transactions - 1);
  assert.equal(Math.round((dashboardBefore.salesToday - dashboardAfter.salesToday) * 100) / 100, total);
  assert.equal(Math.abs(Math.round(((await getShiftSummary(shiftId)).expectedCash - (expectedBefore - total)) * 100)), 0, 'el efectivo esperado del turno excluye la venta eliminada');

  // Plazo vencido: también se valida en el backend.
  const late = await paidSale();
  const lateId = late.body.data.id;
  await pool.query(`UPDATE movimiento_inventario SET fecha = fecha - interval '301 seconds' WHERE referencia=$1`, [`VENTA-${lateId}`]);
  const lateDetail = await request(app).get(`/api/ventas/historial/${lateId}`).set(auth(tokens.admin));
  assert.deepEqual([lateDetail.body.data.deletion.allowed, lateDetail.body.data.deletion.secondsLeft], [false, 0]);
  const expired = await request(app).delete(`/api/ventas/historial/${lateId}`).set(auth(tokens.admin));
  assert.deepEqual([expired.status, expired.body.code], [409, 'SALE_DELETION_EXPIRED']);
  assert.equal((await pool.query('SELECT estado FROM venta WHERE id_venta=$1', [lateId])).rows[0].estado, 'PAGADA');

  // Una venta no confirmada no se elimina por esta vía; una inexistente da 404.
  const draft = await createDraftSale();
  assert.deepEqual([(await request(app).delete(`/api/ventas/historial/${draft.id}`).set(auth(tokens.admin))).body.code], ['SALE_NOT_DELETABLE']);
  assert.equal((await request(app).delete('/api/ventas/historial/999999').set(auth(tokens.admin))).status, 404);
});

// ---------------------------------------------------------------------------
// Correcciones de los hallazgos E2E (D1–D5)
// ---------------------------------------------------------------------------

async function cashierId(username) {
  return (await pool.query('SELECT id_usuario FROM usuario WHERE usuario=$1', [username])).rows[0].id_usuario;
}

async function openShiftId(username) {
  return (await pool.query("SELECT id_cierre FROM cierre_caja WHERE id_usuario=$1 AND estado='ABIERTA'", [await cashierId(username)])).rows[0]?.id_cierre;
}

async function paidDraft(productId, quantity) {
  const sale = await createDraftSale();
  if (productId !== ids.rice || quantity !== 1) {
    await request(app).delete(`/api/ventas/${sale.id}/items/${sale.items[0].id}`).set(auth(tokens.cashier)).expect(200);
    await request(app).post(`/api/ventas/${sale.id}/items`).set(auth(tokens.cashier)).send({ productId, quantity }).expect(200);
  }
  const current = (await request(app).get(`/api/ventas/${sale.id}`).set(auth(tokens.cashier))).body.data;
  await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier)).set('Idempotency-Key', saleKey())
    .send({ method: 'EFECTIVO', amount: current.total, receivedAmount: current.total }).expect(201);
  return current;
}

test('H1 venta cobrada que pierde el stock: bloquea el cierre y se anula con devolución trazable', async () => {
  const product = await request(app).post('/api/productos').set(auth(tokens.admin))
    .send({ categoryId: 1, name: 'Producto carrera H1', price: 5, minimumStock: 0, initialStock: 3 });
  assert.equal(product.status, 201);
  const productId = product.body.data.id;
  const sale = await paidDraft(productId, 3);
  // Otra operación se lleva el stock antes de confirmar (lo que en PostgreSQL real hace una venta concurrente).
  await request(app).post('/api/inventario/movimientos').set(auth(tokens.admin))
    .send({ productId, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 3, reason: 'Venta en otra caja (simulada)' }).expect(201);
  const confirm = await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier));
  assert.equal(confirm.status, 409); assert.equal(confirm.body.code, 'INSUFFICIENT_STOCK');

  // El cierre no puede ocultar el pago huérfano.
  const shiftId = await openShiftId('mlopez');
  const summaryBefore = (await request(app).get(`/api/caja/cierres/${shiftId}`).set(auth(tokens.admin))).body.data;
  assert.ok(summaryBefore.pendingPaidSales.some((pending) => pending.id === sale.id && pending.paid === 15));
  const blockedClose = await request(app).post('/api/caja/cierre').set(auth(tokens.cashier)).send({ cashRegisterId: 1, countedAmount: 0, observation: 'x' });
  assert.equal(blockedClose.status, 409); assert.equal(blockedClose.body.code, 'PAID_SALES_PENDING');
  assert.equal(await openShiftId('mlopez'), shiftId);

  // Validaciones y permisos.
  assert.equal((await request(app).post(`/api/ventas/${sale.id}/devolucion`).set(auth(tokens.cashier)).send({ reason: 'x' })).status, 422);
  assert.equal((await request(app).post(`/api/ventas/${sale.id}/devolucion`).set(auth(tokens.secondCashier)).send({ reason: 'Sin stock' })).status, 404);
  assert.equal((await request(app).post(`/api/ventas/${sale.id}/devolucion`).set(auth(tokens.inventory)).send({ reason: 'Sin stock' })).status, 404); // desde 014 jtorres es otro cajero
  assert.equal((await request(app).post(`/api/ventas/${sale.id}/devolucion`).send({ reason: 'Sin stock' })).status, 401);

  const refunded = await request(app).post(`/api/ventas/${sale.id}/devolucion`).set(auth(tokens.cashier)).send({ reason: 'Stock agotado por otra venta' });
  assert.equal(refunded.status, 200);
  assert.equal(refunded.body.data.status, 'ANULADA');
  assert.equal(refunded.body.data.refundedAmount, 15);
  assert.equal(refunded.body.data.shiftId, shiftId);
  // El pago original se conserva APROBADO; la devolución queda registrada aparte.
  assert.equal((await pool.query('SELECT estado FROM pago WHERE id_venta=$1', [sale.id])).rows[0].estado, 'APROBADO');
  const refundRow = (await pool.query('SELECT monto,metodo_pago,motivo,id_cierre,id_usuario FROM devolucion_pago WHERE id_venta=$1', [sale.id])).rows;
  assert.equal(refundRow.length, 1);
  assert.equal(Number(refundRow[0].monto), 15); assert.equal(refundRow[0].metodo_pago, 'EFECTIVO');
  assert.equal(refundRow[0].id_cierre, shiftId); assert.equal(refundRow[0].id_usuario, await cashierId('mlopez'));
  assert.equal((await pool.query('SELECT estado FROM venta WHERE id_venta=$1', [sale.id])).rows[0].estado, 'ANULADA');
  assert.equal((await pool.query(`SELECT 1 FROM auditoria WHERE accion='VENTA_ANULADA_CON_DEVOLUCION' AND descripcion LIKE $1`, [`Venta ${sale.id} %`])).rowCount, 1);

  // No se repite ni se reabre.
  const again = await request(app).post(`/api/ventas/${sale.id}/devolucion`).set(auth(tokens.cashier)).send({ reason: 'Otra vez' });
  assert.equal(again.status, 409); assert.equal(again.body.code, 'SALE_ALREADY_REFUNDED');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM devolucion_pago WHERE id_venta=$1', [sale.id])).rows[0].n, 1);
  assert.equal((await request(app).post(`/api/ventas/${sale.id}/pagos`).set(auth(tokens.cashier)).set('Idempotency-Key', saleKey())
    .send({ method: 'EFECTIVO', amount: 1, receivedAmount: 1 })).status, 409);

  // Caja: el resumen ya no la cuenta como pendiente y registra la devolución; reporte y resumen coinciden.
  const summaryAfter = (await request(app).get(`/api/caja/cierres/${shiftId}`).set(auth(tokens.admin))).body.data;
  assert.ok(!summaryAfter.pendingPaidSales.some((pending) => pending.id === sale.id));
  assert.equal(summaryAfter.refunds.count >= 1 && summaryAfter.refunds.total >= 15, true);
  assert.equal(Math.round((summaryBefore.expectedCash - summaryAfter.expectedCash) * 100) / 100, 15);
  const cashReport = await request(app).get('/api/reportes/caja').set(auth(tokens.admin));
  const row = cashReport.body.data.rows.find((item) => Number(item.id) === shiftId);
  assert.ok(Number(row.refunds) >= 15);
});

test('H1 una venta sin pagos no usa la devolución; un administrador puede devolver; sin turno no se cobra', async () => {
  const draft = await createDraftSale();
  const noPayment = await request(app).post(`/api/ventas/${draft.id}/devolucion`).set(auth(tokens.cashier)).send({ reason: 'Sin pago' });
  assert.equal(noPayment.status, 409); assert.equal(noPayment.body.code, 'SALE_HAS_NO_PAYMENT');
  await request(app).post(`/api/ventas/${draft.id}/anular`).set(auth(tokens.cashier)).expect(200);

  const paid = await paidDraft(ids.rice, 1);
  const byAdmin = await request(app).post(`/api/ventas/${paid.id}/devolucion`).set(auth(tokens.admin)).send({ reason: 'Cliente desistió' });
  assert.equal(byAdmin.status, 200);
  assert.equal((await pool.query('SELECT id_usuario FROM devolucion_pago WHERE id_venta=$1', [paid.id])).rows[0].id_usuario, await cashierId('admin'));
  const confirmed = await request(app).post(`/api/ventas/${paid.id}/confirmar`).set(auth(tokens.cashier));
  assert.equal(confirmed.status, 409);

  // Venta confirmada: la devolución no aplica (usa la eliminación del historial).
  const done = await paidDraft(ids.rice, 1);
  await request(app).post(`/api/ventas/${done.id}/confirmar`).set(auth(tokens.cashier)).expect(200);
  const notRefundable = await request(app).post(`/api/ventas/${done.id}/devolucion`).set(auth(tokens.cashier)).send({ reason: 'Tarde' });
  assert.equal(notRefundable.status, 409); assert.equal(notRefundable.body.code, 'SALE_NOT_REFUNDABLE');

  // Segunda cajera en su propia caja: borrador sin pagar, cierra el turno y ya no puede cobrarlo.
  const box = await pool.query("INSERT INTO caja(codigo,descripcion) VALUES ('CAJA-T2','Caja de prueba') RETURNING id_caja");
  const boxId = box.rows[0].id_caja;
  await request(app).post('/api/caja/apertura').set(auth(tokens.secondCashier)).send({ cashRegisterId: boxId, initialAmount: 10 }).expect(201);
  const created = await request(app).post('/api/ventas').set(auth(tokens.secondCashier)).set('Idempotency-Key', saleKey()).send({ cashRegisterId: boxId });
  const item = await request(app).post(`/api/ventas/${created.body.data.id}/items`).set(auth(tokens.secondCashier)).send({ productId: ids.rice, quantity: 1 });
  await request(app).post('/api/caja/cierre').set(auth(tokens.secondCashier)).send({ cashRegisterId: boxId, countedAmount: 10 }).expect(200);
  const orphan = await request(app).post(`/api/ventas/${created.body.data.id}/pagos`).set(auth(tokens.secondCashier)).set('Idempotency-Key', saleKey())
    .send({ method: 'EFECTIVO', amount: item.body.data.total, receivedAmount: item.body.data.total });
  assert.equal(orphan.status, 409); assert.equal(orphan.body.code, 'CASH_NOT_OPEN');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM pago WHERE id_venta=$1', [created.body.data.id])).rows[0].n, 0);
});

test('H2/H3 movimientos con dirección y saldo; el stock inicial genera el movimiento de apertura', async () => {
  const created = await request(app).post('/api/productos').set(auth(tokens.admin))
    .send({ categoryId: 1, code: 'H3-APERTURA', name: 'Producto apertura', price: 2, minimumStock: 1, initialStock: 7 });
  assert.equal(created.status, 201);
  const productId = created.body.data.id;
  const opening = (await pool.query('SELECT tipo_movimiento,cantidad,direccion,stock_resultante,referencia FROM movimiento_inventario WHERE id_producto=$1', [productId])).rows;
  assert.deepEqual(opening, [{ tipo_movimiento: 'INGRESO', cantidad: 7, direccion: 'ENTRADA', stock_resultante: 7, referencia: `APERTURA-${productId}` }]);
  const empty = await request(app).post('/api/productos').set(auth(tokens.admin))
    .send({ categoryId: 1, code: 'H3-SIN-STOCK', name: 'Producto sin stock', price: 2, minimumStock: 0 });
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM movimiento_inventario WHERE id_producto=$1', [empty.body.data.id])).rows[0].n, 0);

  const down = await request(app).post('/api/inventario/movimientos').set(auth(tokens.admin))
    .send({ productId, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 2, reason: 'Merma' });
  const up = await request(app).post('/api/inventario/movimientos').set(auth(tokens.admin))
    .send({ productId, type: 'AJUSTE', adjustment: 'POSITIVO', quantity: 4, reason: 'Conteo' });
  assert.equal(down.body.data.direction, 'SALIDA'); assert.equal(down.body.data.resultingStock, 5);
  assert.equal(up.body.data.direction, 'ENTRADA'); assert.equal(up.body.data.resultingStock, 9);
  // El listado GET /api/inventario/movimientos (direction, signedQuantity, resultingStock) usa un JOIN que
  // pg-mem no ejecuta ("lookups on joins"); se valida contra PostgreSQL real en el E2E D5. Aquí, los datos persistidos:
  const persisted = (await pool.query('SELECT direccion,cantidad,stock_resultante FROM movimiento_inventario WHERE id_producto=$1 ORDER BY id_movimiento', [productId])).rows;
  assert.deepEqual(persisted, [
    { direccion: 'ENTRADA', cantidad: 7, stock_resultante: 7 },
    { direccion: 'SALIDA', cantidad: 2, stock_resultante: 5 },
    { direccion: 'ENTRADA', cantidad: 4, stock_resultante: 9 },
  ]);
  // El saldo se reconstruye solo con los movimientos persistidos.
  const rebuilt = persisted.reduce((sum, movement) => sum + (movement.direccion === 'ENTRADA' ? 1 : -1) * movement.cantidad, 0);
  assert.equal(rebuilt, (await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [productId])).rows[0].stock_actual);
  const audit = (await pool.query(`SELECT descripcion FROM auditoria WHERE accion='MOVIMIENTO_INVENTARIO' AND descripcion LIKE $1`, [`% producto ${productId}:%`])).rows.map((r) => r.descripcion);
  assert.ok(audit.some((text) => text.includes('AJUSTE SALIDA -2') && text.includes('stock 7 -> 5')));

  // Las ventas registran SALIDA con saldo.
  const sale = await paidDraft(productId, 2);
  await request(app).post(`/api/ventas/${sale.id}/confirmar`).set(auth(tokens.cashier)).expect(200);
  const exit = (await pool.query(`SELECT direccion,stock_resultante FROM movimiento_inventario WHERE referencia=$1`, [`VENTA-${sale.id}`])).rows[0];
  assert.deepEqual(exit, { direccion: 'SALIDA', stock_resultante: 7 });
});

test('H6 SKU automático NM-000001 opcional, sin duplicados y sin tocar códigos existentes', async () => {
  const existing = (await pool.query('SELECT id_producto,codigo_barra FROM producto ORDER BY id_producto')).rows;
  const base = { categoryId: 1, price: 3, minimumStock: 0 };
  const first = await request(app).post('/api/productos').set(auth(tokens.admin)).send({ ...base, name: 'SKU auto 1' });
  assert.equal(first.status, 201);
  assert.match(first.body.data.code, /^NM-\d{6}$/);
  const n = Number(first.body.data.code.slice(3));
  // Un código manual que coincide con el siguiente valor se respeta y el generador lo salta.
  const manual = await request(app).post('/api/productos').set(auth(tokens.admin)).send({ ...base, code: `NM-${String(n + 1).padStart(6, '0')}`, name: 'SKU manual' });
  assert.equal(manual.status, 201);
  const blank = await request(app).post('/api/productos').set(auth(tokens.admin)).send({ ...base, code: '   ', name: 'SKU auto 2' });
  assert.equal(blank.status, 201);
  assert.equal(blank.body.data.code, `NM-${String(n + 2).padStart(6, '0')}`);
  const burst = await Promise.all([1, 2, 3, 4, 5].map((i) => request(app).post('/api/productos').set(auth(tokens.admin)).send({ ...base, name: `SKU lote ${i}` })));
  assert.ok(burst.every((response) => response.status === 201));
  assert.equal(new Set(burst.map((response) => response.body.data.code)).size, 5);
  assert.equal((await pool.query(`SELECT 1 FROM auditoria WHERE accion='PRODUCTO_CREADO' AND descripcion=$1`, [`Producto ${first.body.data.code} creado (SKU automático)`])).rowCount, 1);
  // Duplicados y edición siguen protegidos; los códigos previos no cambian.
  assert.equal((await request(app).post('/api/productos').set(auth(tokens.admin)).send({ ...base, code: first.body.data.code, name: 'Dup' })).body.code, 'DUPLICATE_CODE');
  assert.equal((await request(app).put(`/api/productos/${first.body.data.id}`).set(auth(tokens.admin)).send({ code: '' })).status, 422);
  const existingIds = new Set(existing.map((r) => r.id_producto));
  const after = (await pool.query('SELECT id_producto,codigo_barra FROM producto ORDER BY id_producto')).rows.filter((r) => existingIds.has(r.id_producto));
  assert.deepEqual(after, existing);
});

test('H4 alta y edición de categorías quedan auditadas con usuario y cambios', async () => {
  const created = await request(app).post('/api/categorias').set(auth(tokens.admin)).send({ name: 'Categoría auditada H4' });
  assert.equal(created.status, 201);
  const updated = await request(app).put(`/api/categorias/${created.body.data.id}`).set(auth(tokens.admin)).send({ name: 'Categoría H4 editada', active: false });
  assert.equal(updated.status, 200);
  const rows = (await pool.query(`SELECT accion,id_usuario,descripcion FROM auditoria WHERE accion LIKE 'CATEGORIA_%' AND descripcion LIKE $1 ORDER BY id_auditoria`,
    [`Categoría ${created.body.data.id} %`])).rows;
  assert.deepEqual(rows.map((r) => r.accion), ['CATEGORIA_CREADA', 'CATEGORIA_ACTUALIZADA']);
  assert.equal(rows[0].id_usuario, await cashierId('admin'));
  assert.equal(rows[1].id_usuario, await cashierId('admin'));
  assert.match(rows[1].descripcion, /nombre "Categoría auditada H4" -> "Categoría H4 editada".*estado ACTIVO -> INACTIVO/);
  const missing = await request(app).put('/api/categorias/999999').set(auth(tokens.admin)).send({ name: 'Nada que editar' });
  assert.equal(missing.status, 404);
  const duplicate = await request(app).post('/api/categorias').set(auth(tokens.admin)).send({ name: 'Categoría H4 editada' });
  assert.equal(duplicate.status, 409);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM auditoria WHERE accion LIKE 'CATEGORIA_%' AND descripcion LIKE $1`, [`Categoría ${created.body.data.id} %`])).rows[0].n, 2);
});

test('H5 historial de reportes: solo administrador, filtros, paginación, orden y validación', async () => {
  await request(app).get('/api/reportes/ventas').set(auth(tokens.admin)).expect(200);
  await request(app).get('/api/reportes/inventario').set(auth(tokens.admin)).expect(200);
  await request(app).get('/api/reportes/inventario').set(auth(tokens.admin)).expect(200);
  const total = (await pool.query('SELECT count(*)::int AS n FROM reporte')).rows[0].n;
  const all = await request(app).get('/api/reportes/historial').set(auth(tokens.admin));
  assert.equal(all.status, 200);
  assert.equal(all.body.data.total, total);
  assert.equal(all.body.data.order, 'desc');
  assert.ok(all.body.data.rows.length <= 20);
  assert.ok(all.body.data.rows[0].username && all.body.data.rows[0].type);
  const ids = all.body.data.rows.map((row) => row.id);
  assert.deepEqual([...ids].sort((a, b) => b - a), ids);
  const inventory = await request(app).get('/api/reportes/historial?type=inventario&pageSize=1&page=2&order=asc').set(auth(tokens.admin));
  assert.equal(inventory.status, 200);
  const inventoryTotal = (await pool.query(`SELECT count(*)::int AS n FROM reporte WHERE tipo='INVENTARIO'`)).rows[0].n;
  assert.equal(inventory.body.data.total, inventoryTotal);
  assert.equal(inventory.body.data.totalPages, inventoryTotal);
  assert.equal(inventory.body.data.rows.length, 1);
  assert.equal(inventory.body.data.rows[0].type, 'INVENTARIO');
  const byUser = await request(app).get(`/api/reportes/historial?userId=${await cashierId('mlopez')}`).set(auth(tokens.admin));
  assert.equal(byUser.body.data.total, 0);
  const future = await request(app).get('/api/reportes/historial?from=2020-01-01&to=2020-01-02').set(auth(tokens.admin));
  assert.equal(future.body.data.total, 0);
  // Consultar el historial no genera historial.
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM reporte')).rows[0].n, total);
  for (const query of ['type=GANANCIAS', 'pageSize=0', 'pageSize=101', 'page=0', 'order=up', 'extra=1', 'userId=abc']) {
    const invalid = await request(app).get(`/api/reportes/historial?${query}`).set(auth(tokens.admin));
    assert.equal(invalid.status, 422, query);
  }
  assert.equal((await request(app).get('/api/reportes/historial?from=14-12-2026').set(auth(tokens.admin))).status, 422);
  for (const token of [tokens.cashier, tokens.warehouse, tokens.inventory, tokens.worker]) {
    assert.equal((await request(app).get('/api/reportes/historial').set(auth(token))).status, 403);
  }
  assert.equal((await request(app).get('/api/reportes/historial')).status, 401);
});

test('cajas simultáneas: cajas distintas a la vez, una caja con un solo turno y un turno por cajero', async () => {
  // Punto de partida limpio para esta prueba (base de pruebas en memoria).
  await pool.query("UPDATE cierre_caja SET estado='CERRADA',fecha_cierre=NOW() WHERE estado='ABIERTA'");
  const cashMigration = await fs.readFile(new URL('../database/migrations/015_concurrent_cash_registers.sql', import.meta.url), 'utf8');
  await pool.query(cashMigration.slice(cashMigration.indexOf('INSERT INTO public.caja')).replaceAll('public.', ''));
  const caja01 = (await pool.query("SELECT id_caja FROM caja WHERE codigo='CAJA-01'")).rows[0].id_caja;
  const caja02 = (await pool.query("SELECT id_caja FROM caja WHERE codigo='CAJA-02'")).rows[0].id_caja;
  const [cajeroA, cajeroB, cajeroC] = [tokens.secondCashier, tokens.worker, tokens.warehouse];

  const list = await request(app).get('/api/caja/cajas').set(auth(cajeroA));
  assert.equal(list.status, 200);
  const mainRegisters = (rows) => rows.filter((row) => ['CAJA-01', 'CAJA-02'].includes(row.code));
  assert.deepEqual(mainRegisters(list.body.data).map((row) => [row.code, row.occupied]), [['CAJA-01', false], ['CAJA-02', false]]);
  assert.ok(list.body.data.every((row) => !('cashier' in row)), 'no expone quién ocupa la caja');

  const a = await request(app).post('/api/caja/apertura').set(auth(cajeroA)).send({ cashRegisterId: caja01, initialAmount: 100 });
  const b = await request(app).post('/api/caja/apertura').set(auth(cajeroB)).send({ cashRegisterId: caja02, initialAmount: 50 });
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(a.body.data.code, 'CAJA-01'); assert.equal(b.body.data.code, 'CAJA-02');
  assert.equal(Number((await pool.query("SELECT COUNT(*) FROM cierre_caja WHERE estado='ABIERTA'")).rows[0].count), 2);

  // Cada cajero ve su propio turno.
  assert.equal((await request(app).get('/api/caja/estado').set(auth(cajeroA))).body.data.code, 'CAJA-01');
  assert.equal((await request(app).get('/api/caja/estado').set(auth(cajeroB))).body.data.code, 'CAJA-02');
  assert.equal((await request(app).get('/api/caja/estado').set(auth(cajeroC))).body.data, null);
  const seenByA = (await request(app).get('/api/caja/cajas').set(auth(cajeroA))).body.data;
  assert.deepEqual(mainRegisters(seenByA).map((row) => [row.code, row.occupied, row.mine]), [['CAJA-01', true, true], ['CAJA-02', true, false]]);

  // Caja ocupada frente a "ya tienes turno".
  const occupied = await request(app).post('/api/caja/apertura').set(auth(cajeroC)).send({ cashRegisterId: caja01, initialAmount: 10 });
  assert.equal(occupied.status, 409); assert.equal(occupied.body.code, 'CASH_ALREADY_OPEN');
  assert.match(occupied.body.message, /CAJA-01 está ocupada/);
  const second = await request(app).post('/api/caja/apertura').set(auth(cajeroA)).send({ cashRegisterId: caja02, initialAmount: 10 });
  assert.equal(second.status, 409); assert.equal(second.body.code, 'CASHIER_SHIFT_OPEN');
  const missing = await request(app).post('/api/caja/apertura').set(auth(cajeroC)).send({ cashRegisterId: 999999, initialAmount: 10 });
  assert.equal(missing.status, 404);

  // Ventas de ambos cajeros quedan en su caja y su turno.
  const sell = async (token, cashRegisterId) => {
    const created = await request(app).post('/api/ventas').set(auth(token)).set('Idempotency-Key', saleKey()).send({ cashRegisterId });
    assert.equal(created.status, 201);
    return created.body.data.id;
  };
  const saleA = await sell(cajeroA, caja01);
  const saleB = await sell(cajeroB, caja02);
  const owners = (await pool.query('SELECT id_venta,id_caja FROM venta WHERE id_venta IN ($1,$2) ORDER BY id_venta', [saleA, saleB])).rows;
  assert.deepEqual(owners.map((row) => Number(row.id_caja)), [caja01, caja02]);

  // Cerrar CAJA-01 no cierra CAJA-02.
  const closed = await request(app).post('/api/caja/cierre').set(auth(cajeroA)).send({ cashRegisterId: caja01, countedAmount: 100 });
  assert.equal(closed.status, 200); assert.equal(closed.body.data.status, 'CERRADA');
  assert.equal((await request(app).get('/api/caja/estado').set(auth(cajeroB))).body.data.code, 'CAJA-02');
  // Ya libre, el cajero C puede abrir CAJA-01.
  assert.equal((await request(app).post('/api/caja/apertura').set(auth(cajeroC)).send({ cashRegisterId: caja01, initialAmount: 10 })).status, 201);

  // Dos aperturas simultáneas de la misma caja: solo una queda abierta.
  await request(app).post('/api/caja/cierre').set(auth(cajeroC)).send({ cashRegisterId: caja01, countedAmount: 10 });
  const race = await Promise.all([cajeroA, cajeroC].map((token) =>
    request(app).post('/api/caja/apertura').set(auth(token)).send({ cashRegisterId: caja01, initialAmount: 5 })));
  assert.deepEqual(race.map((response) => response.status).sort(), [201, 409]);
  assert.equal(Number((await pool.query("SELECT COUNT(*) FROM cierre_caja WHERE estado='ABIERTA' AND id_caja=$1", [caja01])).rows[0].count), 1);

  // El índice único respalda la regla aunque se salte el servicio.
  const open01 = (await pool.query("SELECT id_usuario FROM cierre_caja WHERE estado='ABIERTA' AND id_caja=$1", [caja01])).rows[0].id_usuario;
  await assert.rejects(pool.query('INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial) VALUES ($1,$2,0)', [caja02, open01]));
  await assert.rejects(pool.query('INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial) VALUES ($1,$2,0)', [caja01, (await pool.query("SELECT id_usuario FROM usuario WHERE usuario='admin'")).rows[0].id_usuario]));
  await pool.query("UPDATE cierre_caja SET estado='CERRADA',fecha_cierre=NOW() WHERE estado='ABIERTA'");
});

test('reportes paginados: 5, 10 o 30 filas, orden estable, totales del conjunto y un solo registro en historial', async () => {
  const historyCount = async () => Number((await pool.query("SELECT COUNT(*) FROM reporte WHERE tipo='PRODUCTOS'")).rows[0].count);
  const full = await request(app).get('/api/reportes/productos').set(auth(tokens.admin));
  assert.equal(full.status, 200);
  assert.ok(!('pagination' in full.body.data), 'sin parámetros se conserva la respuesta completa');
  const all = full.body.data.rows;
  assert.ok(all.length > 5, 'hay más de una página de productos');

  const before = await historyCount();
  const first = await request(app).get('/api/reportes/productos?page=1&pageSize=5').set(auth(tokens.admin));
  assert.equal(first.status, 200);
  assert.equal(first.body.data.rows.length, 5);
  assert.deepEqual(first.body.data.pagination, { page: 1, pageSize: 5, total: all.length, totalPages: Math.ceil(all.length / 5), from: 1, to: 5 });
  assert.equal(await historyCount(), before + 1, 'generar registra una vez');
  const expectedUnits = all.reduce((sum, row) => sum + Number(row.units), 0);
  assert.equal(first.body.data.totals.units, expectedUnits);

  // Recorrer las páginas con historial=false no duplica, no salta filas y no registra historial.
  const seen = [];
  for (let page = 1; page <= Math.ceil(all.length / 5); page += 1) {
    const response = await request(app).get(`/api/reportes/productos?page=${page}&pageSize=5&historial=false`).set(auth(tokens.admin));
    assert.equal(response.status, 200);
    seen.push(...response.body.data.rows.map((row) => row.id));
    assert.equal(response.body.data.totals.units, expectedUnits, 'los totales no dependen de la página');
  }
  assert.deepEqual(seen, all.map((row) => row.id));
  assert.equal(await historyCount(), before + 1);
  const last = await request(app).get(`/api/reportes/productos?page=${Math.ceil(all.length / 10)}&pageSize=10&historial=false`).set(auth(tokens.admin));
  assert.equal(last.body.data.rows.length, all.length - (Math.ceil(all.length / 10) - 1) * 10);
  assert.equal((await request(app).get('/api/reportes/productos?page=1&pageSize=30&historial=false').set(auth(tokens.admin))).body.data.rows.length, Math.min(30, all.length));

  // Solo 5, 10 o 30; page entero; historial booleano; sin paginación en los análisis.
  for (const bad of ['pageSize=20', 'pageSize=0', 'pageSize=abc', 'page=0', 'page=1.5', 'historial=talvez']) {
    const response = await request(app).get(`/api/reportes/productos?${bad}`).set(auth(tokens.admin));
    assert.equal(response.status, 422, bad);
  }
  assert.equal((await request(app).get('/api/reportes/resumen?page=1&pageSize=5').set(auth(tokens.admin))).status, 422);

  // Los filtros de fecha se aplican al conjunto paginado y se devuelven.
  const filtered = await request(app).get('/api/reportes/ventas?page=1&pageSize=5&from=2000-01-01&to=2000-01-31&historial=false').set(auth(tokens.admin));
  assert.equal(filtered.status, 200);
  assert.deepEqual(filtered.body.data.filters, { from: '2000-01-01', to: '2000-01-31' });
  assert.equal(filtered.body.data.pagination.total, 0);
  assert.equal(filtered.body.data.pagination.from, 0);

  // Solo el administrador.
  for (const token of [tokens.cashier, tokens.worker]) {
    assert.equal((await request(app).get('/api/reportes/productos?page=1&pageSize=5').set(auth(token))).status, 403);
  }
});
