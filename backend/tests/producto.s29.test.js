import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { newDb } from 'pg-mem';
import request from 'supertest';

const backendDirectory = fileURLToPath(new URL('..', import.meta.url));
let app;
let pool;
let adminToken;
let cashierToken;
const authIdentities = new Map();
const demoPassword = String.fromCharCode(121, 105, 109, 105, 49, 50, 51);

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost/test';
  process.env.SUPABASE_URL = 'https://test.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'sb_publishable_test_key_1234567890';
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  process.env.PAYMENT_GATEWAY_ENABLED = 'true';
  process.env.SUNAT_ENABLED = 'true';
  const memory = newDb({ autoCreateForeignKeyIndices: true });
  const adapter = memory.adapters.createPg();
  pool = new adapter.Pool();
  await pool.query(await fs.readFile(new URL('../database/migrations/001_initial_schema.sql', import.meta.url), 'utf8'));
  await pool.query('ALTER TABLE usuario ADD COLUMN auth_user_id VARCHAR(36)');
  // 013: el alta registra el movimiento de apertura con dirección y saldo; el SKU automático usa una secuencia.
  await pool.query('ALTER TABLE movimiento_inventario ADD COLUMN direccion VARCHAR(10)');
  await pool.query('ALTER TABLE movimiento_inventario ADD COLUMN stock_resultante INTEGER');
  await pool.query('CREATE SEQUENCE producto_sku_seq START WITH 1');
  const database = await import('../src/config/database.js');
  database.setPool(pool);
  const { seedDatabase } = await import('../src/services/seed.service.js');
  await seedDatabase(pool, { adminPassword: 'NovaTest123!', demoPassword, nodeEnv: 'test' });
  const rows = (await pool.query('SELECT id_usuario,usuario,correo FROM usuario ORDER BY id_usuario')).rows;
  for (const [i, user] of rows.entries()) {
    const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
    await pool.query('UPDATE usuario SET auth_user_id=$1 WHERE id_usuario=$2', [id, user.id_usuario]);
    authIdentities.set(`valid-${user.usuario}`, { id, email: user.correo });
  }
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/auth/v1/user')) {
      const token = options.headers?.Authorization?.replace(/^Bearer\s+/i, '');
      const identity = authIdentities.get(token);
      return new Response(JSON.stringify(identity || { message: 'invalid token' }), { status: identity ? 200 : 401 });
    }
    return new Response('{}', { status: 404 });
  };
  app = (await import('../src/app.js')).default;

  async function login(loginName) {
    const user = (await pool.query('SELECT usuario FROM usuario WHERE usuario=$1 OR correo=$1', [loginName.toLowerCase()])).rows[0];
    assert.ok(user);
    return `valid-${user.usuario}`;
  }
  adminToken = await login('admin');
  cashierToken = await login('mlopez');
});

after(async () => pool?.end());

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const productInput = (overrides = {}) => ({
  categoryId: 1,
  code: `S29-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
  name: 'Producto Sesión 29',
  description: 'Producto de prueba',
  price: 12.5,
  minimumStock: 2,
  maximumStock: 20,
  initialStock: 5,
  location: 'A-01',
  ...overrides,
});

async function counts() {
  const products = await pool.query('SELECT count(*)::int AS total FROM producto');
  const inventory = await pool.query('SELECT count(*)::int AS total FROM inventario');
  return { products: products.rows[0].total, inventory: inventory.rows[0].total };
}

function startServerWithEnvironment(overrides) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/server.js'], {
      cwd: backendDirectory,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        DOTENV_CONFIG_PATH: path.join(backendDirectory, '.env.s29-missing'),
        NODE_ENV: 'test',
        PORT: '0',
        DB_TARGET: 'docker',
        DB_HOST: '127.0.0.1',
        DB_PORT: '5433',
        DB_NAME: 'nova_market_test',
        DB_USER: 'fake-test-user',
        DB_PASSWORD: 'fake-test-password',
        DATABASE_URL: '',
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_test_key_1234567890',
        ...overrides,
        DATABASE_URL: undefined,
      },
      windowsHide: true,
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk; });

    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('El proceso de arranque no terminó tras rechazar la configuración inválida.'));
    }, 5000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      resolve({ code, signal, output });
    });
  });
}

function assertFieldError(response, field) {
  assert.equal(response.body.code, 'VALIDATION_ERROR');
  assert.ok(response.body.details?.fieldErrors?.[field], `details debe identificar el campo ${field}`);
}

test('TC-01 datos válidos crean producto ACTIVO, inventario, DTO y auditoría', async () => {
  const input = productInput();
  const response = await request(app).post('/api/productos').set(auth(adminToken)).send(input);

  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.code, input.code);
  assert.equal(response.body.data.stock, input.initialStock);
  assert.equal(response.body.data.status, 'DISPONIBLE');
  assert.equal(response.body.data.active, true);
  const product = await pool.query('SELECT id_producto,estado FROM producto WHERE codigo_barra=$1', [input.code]);
  assert.equal(product.rows[0].estado, 'ACTIVO');
  const category = await pool.query('SELECT nombre FROM categoria WHERE id_categoria=$1', [input.categoryId]);
  assert.deepEqual(response.body, {
    success: true,
    data: {
      id: product.rows[0].id_producto,
      code: input.code,
      name: input.name,
      description: input.description,
      categoryId: input.categoryId,
      category: category.rows[0].nombre,
      price: input.price,
      stock: input.initialStock,
      minimumStock: input.minimumStock,
      maximumStock: input.maximumStock,
      location: input.location,
      status: 'DISPONIBLE',
      active: true,
    },
    message: 'Producto creado.',
  });
  const audit = await pool.query(
    `SELECT 1 FROM auditoria WHERE accion='PRODUCTO_CREADO' AND descripcion=$1`,
    [`Producto ${input.code} creado`],
  );
  assert.equal(audit.rowCount, 1);
});

test('TC-02 nombre nulo, ausente, vacío o en blanco devuelve 422 sin persistir', async () => {
  for (const name of [null, undefined, '', '   ']) {
    const input = productInput();
    if (name === undefined) delete input.name;
    else input.name = name;
    const beforeCounts = await counts();
    const response = await request(app).post('/api/productos').set(auth(adminToken)).send(input);
    const afterCounts = await counts();
    assert.equal(response.status, 422);
    assertFieldError(response, 'name');
    assert.deepEqual(afterCounts, beforeCounts);
  }
});

test('TC-03 nombre que supera el máximo devuelve 422 sin persistir', async () => {
  const input = productInput({ name: 'N'.repeat(101) });
  const beforeCounts = await counts();
  const response = await request(app).post('/api/productos').set(auth(adminToken)).send(input);
  const afterCounts = await counts();
  assert.equal(response.status, 422);
  assertFieldError(response, 'name');
  assert.deepEqual(afterCounts, beforeCounts);
});

test('TC-04 descripción que supera el máximo devuelve 422 sin persistir', async () => {
  const input = productInput({ description: 'D'.repeat(256) });
  const beforeCounts = await counts();
  const response = await request(app).post('/api/productos').set(auth(adminToken)).send(input);
  const afterCounts = await counts();
  assert.equal(response.status, 422);
  assertFieldError(response, 'description');
  assert.deepEqual(afterCounts, beforeCounts);
});

test('TC-05 categoría inexistente o inválida devuelve 422 sin persistir', async () => {
  for (const categoryId of [2147483647, 0, -1, 'no-es-numero']) {
    const input = productInput({ categoryId });
    const beforeCounts = await counts();
    const response = await request(app).post('/api/productos').set(auth(adminToken)).send(input);
    const afterCounts = await counts();
    assert.equal(response.status, 422);
    assertFieldError(response, 'categoryId');
    assert.deepEqual(afterCounts, beforeCounts);
  }
});

test('TC-06 una falla de persistencia responde 500 genérico sin filtrar detalles internos', async () => {
  const { createCatalogService } = await import('../src/services/catalog.service.js');
  assert.equal(typeof createCatalogService, 'function');
  const catalog = createCatalogService({
    productRepository: {
      async createProduct() {
        throw Object.assign(
          new Error('INSERT INTO producto(codigo_barra) failed with 23503'),
          { code: '23503', details: { sql: 'INSERT INTO producto(codigo_barra)' } },
        );
      },
    },
  });
  const { asyncHandler } = await import('../src/utils/asyncHandler.js');
  const { ok } = await import('../src/utils/response.js');
  const { errorHandler } = await import('../src/middlewares/errorHandler.js');
  const testApp = express();
  testApp.use(express.json());
  testApp.post('/api/productos', asyncHandler(async (req, res) =>
    ok(res, await catalog.createProduct(req.body, { userId: 1, ip: '127.0.0.1' }), 'Producto creado.', 201)));
  testApp.use(errorHandler);

  const loggedErrors = [];
  const errorLogger = console.error;
  console.error = (error) => loggedErrors.push(error);
  let response;
  try {
    response = await request(testApp).post('/api/productos').send(productInput());
  } finally {
    console.error = errorLogger;
  }
  const serialized = JSON.stringify(response.body);
  assert.equal(response.status, 500);
  assert.equal(response.body.message, 'Error interno del servidor.');
  assert.equal(response.body.code, 'INTERNAL_ERROR');
  assert.equal(Object.hasOwn(response.body, 'details'), false);
  assert.doesNotMatch(serialized, /23503|INSERT|producto|codigo_barra|stack/i);
  assert.equal(loggedErrors[0].code, '23503');
});

test('TC-07 el arranque real rechaza límites inválidos antes de escuchar y conserva la validación unitaria', async () => {
  const startupCases = [
    {
      PRODUCT_NAME_MAX: 'cien',
      expectedMessage: 'PRODUCT_NAME_MAX debe ser un entero positivo.',
    },
    {
      PRODUCT_NAME_MIN: '101',
      PRODUCT_NAME_MAX: '100',
      expectedMessage: 'PRODUCT_NAME_MIN no puede ser mayor que PRODUCT_NAME_MAX.',
    },
  ];
  for (const { expectedMessage, ...overrides } of startupCases) {
    const result = await startServerWithEnvironment(overrides);
    assert.notEqual(result.code, 0);
    assert.equal(result.signal, null);
    assert.equal(result.output.trim(), expectedMessage);
    assert.doesNotMatch(result.output, /NOVA API escuchando/);
  }

   const { assertRuntimeEnv } = await import('../src/config/env.js');

  const baseEnvironment = { ...process.env };
delete baseEnvironment.DATABASE_URL;

  const validRuntimeEnvironment = {
    ...baseEnvironment,
    DB_TARGET: 'docker',
    DB_HOST: '127.0.0.1',
    DB_PORT: '5433',
    DB_NAME: 'nova_market_test',
    DB_USER: 'fake-test-user',
    DB_PASSWORD: 'fake-test-password',
  };

  assert.throws(
    () => assertRuntimeEnv({
      ...validRuntimeEnvironment,
      PRODUCT_NAME_MAX: 'cien',
    }),
    /PRODUCT_NAME_MAX/,
  );

  assert.throws(
    () => assertRuntimeEnv({
      ...validRuntimeEnvironment,
      PRODUCT_NAME_MIN: '101',
      PRODUCT_NAME_MAX: '100',
    }),
    /PRODUCT_NAME_MIN.*PRODUCT_NAME_MAX/,
     );
  });

test('Extra A código duplicado responde 409 DUPLICATE_CODE', async () => {
  const input = productInput({ code: 'S29-DUPLICADO' });
  assert.equal((await request(app).post('/api/productos').set(auth(adminToken)).send(input)).status, 201);
  const duplicate = await request(app).post('/api/productos').set(auth(adminToken)).send(input);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, 'DUPLICATE_CODE');
});

test('Extra B crear producto requiere token y rol autorizado', async () => {
  const input = productInput();
  assert.equal((await request(app).post('/api/productos').send(input)).status, 401);
  const forbidden = await request(app).post('/api/productos').set(auth(cashierToken)).send(input);
  assert.equal(forbidden.status, 403);
});

test('Extra C active:false en el alta no crea el producto inactivo', async () => {
  const input = productInput({ active: false });
  const response = await request(app).post('/api/productos').set(auth(adminToken)).send(input);
  assert.equal(response.status, 201);
  assert.equal(response.body.data.active, true);
  const stored = await pool.query('SELECT estado FROM producto WHERE codigo_barra=$1', [input.code]);
  assert.equal(stored.rows[0].estado, 'ACTIVO');
});

test('PUT de producto rechaza categoría inexistente sin modificar ni auditar el producto', async () => {
  const input = productInput();
  const created = await request(app).post('/api/productos').set(auth(adminToken)).send(input);
  assert.equal(created.status, 201);
  const productId = created.body.data.id;
  const before = await pool.query(
    'SELECT id_categoria,nombre,descripcion,precio_venta,estado FROM producto WHERE id_producto=$1',
    [productId],
  );
  const auditBefore = await pool.query(
    "SELECT count(*)::int AS total FROM auditoria WHERE accion='PRODUCTO_ACTUALIZADO' AND descripcion=$1",
    [`Producto ${productId} actualizado`],
  );

  const response = await request(app).put(`/api/productos/${productId}`).set(auth(adminToken)).send({
    categoryId: 2147483647,
    name: 'No debe persistirse',
  });

  assert.equal(response.status, 422);
  assertFieldError(response, 'categoryId');
  const after = await pool.query(
    'SELECT id_categoria,nombre,descripcion,precio_venta,estado FROM producto WHERE id_producto=$1',
    [productId],
  );
  const auditAfter = await pool.query(
    "SELECT count(*)::int AS total FROM auditoria WHERE accion='PRODUCTO_ACTUALIZADO' AND descripcion=$1",
    [`Producto ${productId} actualizado`],
  );
  assert.deepEqual(after.rows, before.rows);
  assert.equal(auditAfter.rows[0].total, auditBefore.rows[0].total);
});

test('PUT conserva campos omitidos, limpia anulables con null y rechaza limpiar campos obligatorios', async () => {
  const input = productInput({ description: 'Descripción inicial', maximumStock: 20, location: 'A-01' });
  const created = await request(app).post('/api/productos').set(auth(adminToken)).send(input);
  assert.equal(created.status, 201);
  const productId = created.body.data.id;

  const normalUpdate = await request(app).put(`/api/productos/${productId}`).set(auth(adminToken)).send({
    name: 'Producto actualizado',
    price: 18.75,
  });
  assert.equal(normalUpdate.status, 200);
  assert.equal(normalUpdate.body.data.name, 'Producto actualizado');
  assert.equal(normalUpdate.body.data.description, input.description);
  assert.equal(normalUpdate.body.data.maximumStock, input.maximumStock);
  assert.equal(normalUpdate.body.data.location, input.location);

  const clearUpdate = await request(app).put(`/api/productos/${productId}`).set(auth(adminToken)).send({
    description: null,
    maximumStock: null,
    location: null,
  });
  assert.equal(clearUpdate.status, 200);
  assert.equal(clearUpdate.body.data.description, null);
  assert.equal(clearUpdate.body.data.maximumStock, null);
  assert.equal(clearUpdate.body.data.location, null);

  const beforeInvalidUpdate = await pool.query(
    'SELECT nombre,descripcion,precio_venta FROM producto WHERE id_producto=$1',
    [productId],
  );
  const invalidUpdate = await request(app).put(`/api/productos/${productId}`).set(auth(adminToken)).send({ name: null });
  assert.equal(invalidUpdate.status, 422);
  assertFieldError(invalidUpdate, 'name');
  const afterInvalidUpdate = await pool.query(
    'SELECT nombre,descripcion,precio_venta FROM producto WHERE id_producto=$1',
    [productId],
  );
  assert.deepEqual(afterInvalidUpdate.rows, beforeInvalidUpdate.rows);
});

test('regla de dominio calcula AGOTADO, STOCK_BAJO y DISPONIBLE sin HTTP ni base de datos', async () => {
  const { getInitialStock, getStockStatus } = await import('../src/domain/product.js');
  assert.equal(getInitialStock(undefined), 0);
  assert.equal(getStockStatus(0, 3), 'AGOTADO');
  assert.equal(getStockStatus(2, 3), 'STOCK_BAJO');
  assert.equal(getStockStatus(4, 3), 'DISPONIBLE');
});
