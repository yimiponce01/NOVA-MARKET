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
  const database = await import('../src/config/database.js');
  database.setPool(pool);
  ({ seedDatabase, seedLoginDemoUser } = await import('../src/services/seed.service.js'));
  await seedDatabase(pool, { adminPassword: 'NovaTest123!', demoPassword, nodeEnv: 'test' });
  const workerRole = await pool.query("INSERT INTO rol(nombre,descripcion,estado) VALUES ('TRABAJADOR','Trabajador','ACTIVO') RETURNING id_rol");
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

test('Supabase Auth entrega perfiles de trabajador y administrador con permisos vigentes', async () => {
  const admin = await request(app).get('/api/auth/me').set(auth(tokens.admin));
  assert.equal(admin.status, 200);
  assert.equal(admin.body.data.rol, 'ADMINISTRADOR');

  const worker = await request(app).get('/api/auth/me').set(auth(tokens.worker));
  assert.equal(worker.status, 200);
  assert.equal(worker.body.data.rol, 'TRABAJADOR');
  assert.equal((await request(app).get('/api/inventario').set(auth(tokens.worker))).status, 200);
  assert.equal((await request(app).get('/api/inventario/alertas').set(auth(tokens.worker))).status, 200);
  const denied = await request(app).post('/api/inventario/movimientos').set(auth(tokens.worker)).send({});
  assert.equal(denied.status, 403);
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
  const workerRole = (await pool.query("SELECT id_rol FROM rol WHERE nombre='TRABAJADOR'")).rows[0].id_rol;
  await pool.query('UPDATE usuario SET id_rol=$1 WHERE id_usuario=$2', [workerRole, workerId]);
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
  const invalidQuantity = await request(app).post('/api/inventario/movimientos').set(auth(tokens.inventory))
    .send({ productId: ids.oil, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 0, reason: 'Invalid quantity' });
  assert.equal(invalidQuantity.status, 422);
  const invalidType = await request(app).post('/api/inventario/movimientos').set(auth(tokens.inventory))
    .send({ productId: ids.oil, type: 'UNKNOWN', quantity: 1, reason: 'Invalid movement type' });
  assert.equal(invalidType.status, 422);
  assert.equal((await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [ids.oil])).rows[0].stock_actual, stockBeforeInvalid);

  const movement = await request(app).post('/api/inventario/movimientos').set(auth(tokens.inventory))
    .send({ productId: ids.oil, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 2, reason: 'Conteo físico' });
  assert.equal(movement.status, 201);
  assert.equal(movement.body.data.resultingStock, 6);
  const alerts = await request(app).get('/api/inventario/alertas').set(auth(tokens.inventory));
  assert.equal(alerts.status, 200);
  assert.ok(alerts.body.data.some((alert) => alert.productId === ids.oil));
  const alert = alerts.body.data.find((item) => item.productId === ids.oil);
  const attended = await request(app).patch(`/api/inventario/alertas/${alert.id}/atender`).set(auth(tokens.inventory));
  assert.equal(attended.status, 200);
});

test('orden de compra conserva detalles y recepción incrementa stock', async () => {
  const created = await request(app).post('/api/ordenes-compra').set(auth(tokens.warehouse)).send({
    supplierId: ids.supplier,
    items: [{ productId: ids.oil, quantity: 10, price: 7.5 }],
  });
  assert.equal(created.status, 201);
  const order = created.body.data;
  assert.equal(order.details.length, 1);
  await request(app).patch(`/api/ordenes-compra/${order.id}/estado`).set(auth(tokens.warehouse)).send({ status: 'APROBADA' }).expect(200);
  await request(app).patch(`/api/ordenes-compra/${order.id}/estado`).set(auth(tokens.warehouse)).send({ status: 'ENVIADA' }).expect(200);
  const reception = await request(app).post(`/api/ordenes-compra/${order.id}/recepcion`).set(auth(tokens.warehouse)).send({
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
  const forbidden = await request(app).post('/api/clientes/identificar').set(auth(tokens.worker)).send({ dni: '12345678', consent: true });
  assert.equal(forbidden.status, 403);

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
