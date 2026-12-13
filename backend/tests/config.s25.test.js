import test from 'node:test';
import assert from 'node:assert/strict';
import { getSafeConfigSummary, loadAppConfig } from '../src/config/app-config.js';

const validConfig = {
  NODE_ENV: 'test',
  PORT: '0',
  DATABASE_URL: 'postgresql://test:test@localhost/nova_market_test',
  SUPABASE_URL: 'http://127.0.0.1:16321',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_key_1234567890',
  FEATURE_REPORT_EXPORT: 'true',
  PAYMENT_DRIVER: 'local-cash',
};

test('S25: carga configuracion Supabase/TEST tipada sin requerir JWT propio', () => {
  const config = loadAppConfig(validConfig);
  assert.equal(config.nodeEnv, 'test');
  assert.equal(config.port, 0);
  assert.equal(config.supabaseUrl, validConfig.SUPABASE_URL);
  assert.equal(config.features.reportExport, true);
  assert.equal(config.paymentDriver, 'local-cash');
});

test('S25: rechaza ambiente, rangos, flags y configuracion Supabase invalidos', () => {
  for (const source of [
    { ...validConfig, NODE_ENV: 'staging' },
    { ...validConfig, PORT: '70000' },
    { ...validConfig, DB_POOL_MAX: '0' },
    { ...validConfig, FEATURE_REPORT_EXPORT: 'yes' },
    { ...validConfig, SUPABASE_URL: '' },
    { ...validConfig, SUPABASE_PUBLISHABLE_KEY: '' },
  ]) assert.throws(() => loadAppConfig(source));
});

test('S25: resumen de configuracion no expone credenciales', () => {
  const config = loadAppConfig({
    ...validConfig,
    DATABASE_URL: 'postgresql://secret-user:secret-password@localhost/test',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_secretvalue_1234567890',
  });
  const summary = JSON.stringify(getSafeConfigSummary(config));
  assert.doesNotMatch(summary, /secret-user|secret-password|secretvalue|postgresql:\/\//);
  assert.match(summary, /"supabaseConfigured":true/);
});
