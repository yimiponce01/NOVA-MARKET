import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newDb } from 'pg-mem';
import request from 'supertest';
import { assertConfigSecrets, getSafeConfigSummary, loadAppConfig } from '../src/config/app-config.js';
import { createPaymentProcessor } from '../src/services/payments/payment-processor.factory.js';

const backendDirectory = fileURLToPath(new URL('..', import.meta.url));
const demoPassword = String.fromCharCode(121, 105, 109, 105, 49, 50, 51);

function startServerWithEnv(overrides) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/server.js'], {
      cwd: backendDirectory,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        DOTENV_CONFIG_PATH: path.join(backendDirectory, '.env.s25-missing'),
        NODE_ENV: 'test',
        PORT: '0',
        JWT_SECRET: 'test-only-jwt-secret-with-at-least-32-chars',
        DB_PASSWORD: 'fake-test-password',
        ...overrides,
      },
      windowsHide: true,
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('El proceso no terminó tras detectar configuración inválida.'));
    }, 5000);
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('exit', (code, signal) => { clearTimeout(timeout); resolve({ code, signal, output }); });
  });
}

test('TC-S25-01 perfiles DEV, TEST y PROD válidos cargan AppConfig tipado', () => {
  const dev = loadAppConfig({ NODE_ENV: 'development', PAYMENT_DRIVER: 'mock' });
  assert.equal(dev.nodeEnv, 'development');
  assert.equal(dev.logLevel, 'DEBUG');
  assert.equal(dev.paymentDriver, 'mock');

  const testCfg = loadAppConfig({ NODE_ENV: 'test', PAYMENT_DRIVER: 'mock', RECEIPT_DRIVER: 'sunat_mock' });
  assert.equal(testCfg.nodeEnv, 'test');
  assert.equal(testCfg.logLevel, 'INFO');

  const prod = loadAppConfig({
    NODE_ENV: 'production',
    LOG_LEVEL: 'WARN',
    PAYMENT_DRIVER: 'gateway',
    PAYMENT_GATEWAY_URL: 'https://pagos.ejemplo.test/api',
    PAYMENT_GATEWAY_TOKEN: 'fake-prod-token-placeholder',
    RECEIPT_DRIVER: 'sunat_prod',
    DB_PASSWORD: 'fake-prod-db-password',
    JWT_SECRET: 'fake-jwt-secret-with-more-than-24-chars',
  });
  assert.equal(prod.nodeEnv, 'production');
  assert.equal(prod.logLevel, 'WARN');
  assertConfigSecrets(prod);
});

test('TC-S25-02 rangos, tipos y enums inválidos se rechazan sin defaults silenciosos', () => {
  assert.throws(() => loadAppConfig({ NODE_ENV: 'produccion' }), /NODE_ENV inválido/);
  assert.throws(() => loadAppConfig({ PORT: '-1' }), /PORT debe ser un entero/);
  assert.throws(() => loadAppConfig({ PORT: '70000' }), /PORT debe ser un entero/);
  assert.throws(() => loadAppConfig({ DB_POOL_MAX: '0' }), /DB_POOL_MAX debe ser un entero/);
  assert.throws(() => loadAppConfig({ LOG_LEVEL: 'TRACE' }), /LOG_LEVEL inválido/);
  assert.throws(() => loadAppConfig({ FEATURE_REPORT_EXPORT: 'si' }), /FEATURE_REPORT_EXPORT/);
});

test('TC-S25-03 políticas cruzadas entre ambiente y parámetros bloquean configuraciones inseguras', () => {
  assert.throws(
    () => loadAppConfig({ NODE_ENV: 'production', LOG_LEVEL: 'DEBUG' }),
    /LOG_LEVEL=DEBUG no está permitido en producción/,
  );
  assert.throws(
    () => loadAppConfig({ NODE_ENV: 'production', PAYMENT_DRIVER: 'mock' }),
    /PAYMENT_DRIVER=mock no está permitido en producción/,
  );
  assert.throws(
    () => loadAppConfig({ NODE_ENV: 'production', RECEIPT_DRIVER: 'sunat_mock' }),
    /RECEIPT_DRIVER=sunat_mock no está permitido en producción/,
  );
  assert.throws(
    () => loadAppConfig({ NODE_ENV: 'test', PAYMENT_DRIVER: 'gateway', PAYMENT_GATEWAY_URL: 'https://x.test' }),
    /En test no se permiten proveedores externos reales/,
  );
  const prodHttpGateway = {
    NODE_ENV: 'production',
    LOG_LEVEL: 'INFO',
    PAYMENT_DRIVER: 'gateway',
    PAYMENT_GATEWAY_URL: 'http://inseguro.test',
  };
  assert.throws(() => loadAppConfig(prodHttpGateway), /HTTPS/);
});

test('TC-S25-04 PaymentProcessorFactory selecciona contrato y falla ante driver desconocido', async () => {
  const disabled = createPaymentProcessor('disabled');
  assert.equal((await disabled.process({ method: 'EFECTIVO' })).approved, true);
  await assert.rejects(disabled.process({ method: 'YAPE' }), (err) => err.code === 'INTEGRATION_NOT_CONFIGURED');

  const mock = createPaymentProcessor('mock');
  const mockResult = await mock.process({ method: 'YAPE' });
  assert.equal(mockResult.approved, true);
  assert.equal(mockResult.simulated, true);
  assert.equal(mockResult.reference, 'MOCK-YAPE');

  assert.throws(() => createPaymentProcessor('crypto'), /PAYMENT_DRIVER desconocido/);
});

test('TC-S25-05 getSafeConfigSummary nunca expone secretos ni contraseñas', () => {
  const cfg = loadAppConfig({
    NODE_ENV: 'production',
    LOG_LEVEL: 'INFO',
    DB_PASSWORD: 'super-secret-db-password-demo',
    JWT_SECRET: 'super-secret-jwt-token-over-24-chars',
    PAYMENT_DRIVER: 'gateway',
    PAYMENT_GATEWAY_URL: 'https://gateway.ejemplo.test',
    PAYMENT_GATEWAY_TOKEN: 'super-secret-gateway-token-demo',
  });
  const summary = getSafeConfigSummary(cfg);
  const serialized = JSON.stringify(summary);
  assert.doesNotMatch(serialized, /super-secret/);
  assert.equal(summary.hasDatabaseUrl, true);
  assert.equal(summary.hasJwtSecret, true);
  assert.equal(summary.hasPaymentGatewayToken, true);
});

test('TC-S25-06 arranque real rechaza combinaciones inválidas antes de abrir el puerto', async () => {
  const prodDebug = await startServerWithEnv({ NODE_ENV: 'production', LOG_LEVEL: 'DEBUG' });
  assert.notEqual(prodDebug.code, 0);
  assert.match(prodDebug.output, /LOG_LEVEL=DEBUG no está permitido en producción/);
  assert.doesNotMatch(prodDebug.output, /NOVA API escuchando/);

  const badDriver = await startServerWithEnv({ PAYMENT_DRIVER: 'desconocido' });
  assert.notEqual(badDriver.code, 0);
  assert.match(badDriver.output, /PAYMENT_DRIVER inválido/);
  assert.doesNotMatch(badDriver.output, /NOVA API escuchando/);
});

test('TC-S25-07 feature flag FEATURE_REPORT_EXPORT controla exportación CSV y respeta RBAC', async () => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost/test';
  process.env.JWT_SECRET = 'nova-market-test-secret-with-32-characters';
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  const memory = newDb({ autoCreateForeignKeyIndices: true });
  const adapter = memory.adapters.createPg();
  const pool = new adapter.Pool();
  await pool.query(await fs.readFile(new URL('../database/migrations/001_initial_schema.sql', import.meta.url), 'utf8'));
  const database = await import('../src/config/database.js');
  database.setPool(pool);
  const { seedDatabase } = await import('../src/services/seed.service.js');
  await seedDatabase(pool, { adminPassword: 'NovaTest123!', demoPassword, nodeEnv: 'test' });
  const app = (await import('../src/app.js')).default;

  const adminLogin = await request(app).post('/api/auth/login').send({ login: 'admin', password: 'NovaTest123!' });
  const cashierLogin = await request(app).post('/api/auth/login').send({ login: 'mlopez', password: 'NovaTest123!' });
  const adminToken = adminLogin.body.data.token;
  const cashierToken = cashierLogin.body.data.token;

  const previousFlag = process.env.FEATURE_REPORT_EXPORT;
  try {
    process.env.FEATURE_REPORT_EXPORT = 'false';
    const disabledRes = await request(app).get('/api/reportes/inventario/export').set({ Authorization: `Bearer ${adminToken}` });
    assert.equal(disabledRes.status, 503);
    assert.equal(disabledRes.body.code, 'FEATURE_DISABLED');

    process.env.FEATURE_REPORT_EXPORT = 'true';
    const forbiddenRes = await request(app).get('/api/reportes/inventario/export').set({ Authorization: `Bearer ${cashierToken}` });
    assert.equal(forbiddenRes.status, 403);
    assert.equal(forbiddenRes.body.code, 'FORBIDDEN');

    const enabledRes = await request(app).get('/api/reportes/inventario/export').set({ Authorization: `Bearer ${adminToken}` });
    assert.equal(enabledRes.status, 200);
    assert.match(enabledRes.headers['content-type'], /text\/csv/);
    assert.match(enabledRes.text, /stock/);
  } finally {
    if (previousFlag === undefined) delete process.env.FEATURE_REPORT_EXPORT;
    else process.env.FEATURE_REPORT_EXPORT = previousFlag;
    await pool.end();
  }
});
