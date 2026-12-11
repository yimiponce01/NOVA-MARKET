import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import express from 'express';
import { newDb } from 'pg-mem';
import request from 'supertest';

let app;
let pool;
let adminToken;
let cashierToken;
const demoPassword = String.fromCharCode(121, 105, 109, 105, 49, 50, 51);

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost/test';
  process.env.JWT_SECRET = 'nova-market-test-secret-with-32-characters';
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  process.env.PAYMENT_GATEWAY_ENABLED = 'true';
  process.env.SUNAT_ENABLED = 'true';
  const memory = newDb({ autoCreateForeignKeyIndices: true });
  const adapter = memory.adapters.createPg();
  pool = new adapter.Pool();
  await pool.query(await fs.readFile(new URL('../database/migrations/001_initial_schema.sql', import.meta.url), 'utf8'));
  const database = await import('../src/config/database.js');
  database.setPool(pool);
  const { seedDatabase } = await import('../src/services/seed.service.js');
  await seedDatabase(pool, { adminPassword: 'NovaTest123!', demoPassword, nodeEnv: 'test' });
  app = (await import('../src/app.js')).default;

  async function login(loginName) {
    const response = await request(app).post('/api/auth/login').send({ login: loginName, password: 'NovaTest123!' });
    assert.equal(response.status, 200);
    return response.body.data.token;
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
  const product = await pool.query('SELECT estado FROM producto WHERE codigo_barra=$1', [input.code]);
  assert.equal(product.rows[0].estado, 'ACTIVO');
  const audit = await pool.query(
    `SELECT 1 FROM auditoria WHERE accion='PRODUCTO_CREADO' AND descripcion=$1`,
    [`Producto ${input.code} creado`],
  );
  assert.equal(audit.rowCount, 1);
});

test('TC-02 nombre ausente, vacío o en blanco devuelve 422 sin persistir', async () => {
  for (const name of [undefined, '', '   ']) {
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

test('TC-07 la validación de configuración rechaza límites inválidos e incoherentes', async () => {
  const { assertRuntimeEnv } = await import('../src/config/env.js');
  const original = {
    PRODUCT_NAME_MIN: process.env.PRODUCT_NAME_MIN,
    PRODUCT_NAME_MAX: process.env.PRODUCT_NAME_MAX,
  };
  try {
    process.env.PRODUCT_NAME_MAX = 'cien';
    assert.throws(() => assertRuntimeEnv(), /PRODUCT_NAME_MAX/);
    process.env.PRODUCT_NAME_MIN = '101';
    process.env.PRODUCT_NAME_MAX = '100';
    assert.throws(() => assertRuntimeEnv(), /PRODUCT_NAME_MIN.*PRODUCT_NAME_MAX/);
  } finally {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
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

test('regla de dominio calcula AGOTADO, STOCK_BAJO y DISPONIBLE sin HTTP ni base de datos', async () => {
  const { getInitialStock, getStockStatus } = await import('../src/domain/product.js');
  assert.equal(getInitialStock(undefined), 0);
  assert.equal(getStockStatus(0, 3), 'AGOTADO');
  assert.equal(getStockStatus(2, 3), 'STOCK_BAJO');
  assert.equal(getStockStatus(4, 3), 'DISPONIBLE');
});
