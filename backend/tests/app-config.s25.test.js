import test from 'node:test';
import assert from 'node:assert/strict';
import { getSafeConfigSummary, loadAppConfig } from '../src/config/app-config.js';

const valid = {
  NODE_ENV: 'test',
  PORT: '0',
  DB_TARGET: 'supabase',
  DATABASE_URL: 'postgresql://user:pass@localhost/nova_test',
  SUPABASE_URL: 'http://127.0.0.1:16321', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_key_1234567890',
  FEATURE_REPORT_EXPORT: 'true', PAYMENT_DRIVER: 'local-cash', PRODUCT_CODE_MIN: '1', PRODUCT_CODE_MAX: '20',
};

test('configuración test válida sin JWT_SECRET y con límites/feature flag', () => {
  const config = loadAppConfig(valid);
  assert.equal(config.nodeEnv, 'test');
  assert.equal(config.port, 0);
  assert.equal(config.features.reportExport, true);
  assert.equal(config.paymentDriver, 'local-cash');
  assert.equal(config.productLimits.code.max, 20);
});

test('development y production tienen perfiles válidos distintos', () => {
  const development = loadAppConfig({ ...valid, NODE_ENV: 'development', PORT: '4000' });
  const production = loadAppConfig({ ...valid, NODE_ENV: 'production', PORT: '4000', SUPABASE_URL: 'https://auth.example.test' });
  assert.equal(development.port, 4000);
  assert.equal(development.supabaseUrl, 'http://127.0.0.1:16321');
  assert.equal(production.nodeEnv, 'production');
  assert.equal(production.supabaseUrl, 'https://auth.example.test');
});

test('configuración exige base y Supabase, y falla ante ambiente, tipos y rangos inválidos', () => {
  for (const source of [
    { ...valid, DATABASE_URL: '', DB_PASSWORD: '' },
    { ...valid, SUPABASE_URL: '' },
    { ...valid, NODE_ENV: 'staging' },
    { ...valid, PORT: '70000' },
    { ...valid, DB_POOL_MAX: '0' },
    { ...valid, FEATURE_REPORT_EXPORT: 'yes' },
    { ...valid, PAYMENT_DRIVER: 'gateway' },
    { ...valid, PRODUCT_CODE_MIN: '30', PRODUCT_CODE_MAX: '2' },
    { ...valid, NODE_ENV: 'production', SUPABASE_URL: 'http://localhost:16321' },
  ]) assert.throws(() => loadAppConfig(source));
});

test('configuración ausente en el arranque estricto falla sin revelar secretos', () => {
  assert.throws(
    () => loadAppConfig({ NODE_ENV: 'development' }),
    /DB_TARGET|DATABASE_URL|DB_PASSWORD/,
  );
  const config = loadAppConfig({ ...valid, DATABASE_URL: 'postgresql://secret-user:secret-password@localhost/db', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_secretvalue_1234567890' });
  const summary = JSON.stringify(getSafeConfigSummary(config));
  assert.doesNotMatch(summary, /secret-user|secret-password|secretvalue|postgresql:\/\//);
  assert.match(summary, /"supabaseConfigured":true/);
});

test('valores ausentes opcionales usan defaults seguros en modo no estricto', () => {
  const config = loadAppConfig({}, { strict: false });
  assert.equal(config.features.reportExport, false);
  assert.equal(config.paymentDriver, 'local-cash');
  assert.equal(config.productLimits.code.min, 1);
});
