import 'dotenv/config';
import { assertConfigSecrets, getSafeConfigSummary, loadAppConfig } from './app-config.js';

export { loadAppConfig, getSafeConfigSummary };

export const env = {
  nodeEnv: (process.env.NODE_ENV || 'development').toLowerCase(),
  port: Number(process.env.PORT || 4000),
  logLevel: (process.env.LOG_LEVEL || ((process.env.NODE_ENV || 'development').toLowerCase() === 'development' ? 'DEBUG' : 'INFO')).toUpperCase(),

  databaseUrl: process.env.DATABASE_URL || (process.env.DB_PASSWORD
    ? `postgresql://${encodeURIComponent(process.env.DB_USER || 'nova_user')}:${encodeURIComponent(process.env.DB_PASSWORD)}@${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || 'nova_market'}`
    : ''),

  databaseSsl: process.env.DATABASE_SSL === 'true',
  dbPoolMax: Number(process.env.DB_POOL_MAX || 10),

  dbHost: process.env.DB_HOST || 'localhost',
  dbPort: Number(process.env.DB_PORT || 5432),
  dbName: process.env.DB_NAME || 'nova_market',
  dbUser: process.env.DB_USER || 'nova_user',
  dbPassword: process.env.DB_PASSWORD || '',

  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',

  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),

  backupDir: process.env.BACKUP_DIR || '',
  paymentDriver: (process.env.PAYMENT_DRIVER || 'disabled').toLowerCase(),
  paymentGatewayUrl: process.env.PAYMENT_GATEWAY_URL || '',
  paymentGatewayToken: process.env.PAYMENT_GATEWAY_TOKEN || '',
  receiptDriver: (process.env.RECEIPT_DRIVER || 'local').toLowerCase(),
  features: {
    reportExport: String(process.env.FEATURE_REPORT_EXPORT || 'false').toLowerCase() === 'true',
  },
};

export function assertRuntimeEnv(source = process.env) {
  const validated = loadAppConfig(source);
  assertConfigSecrets(validated);
  return validated;
}
