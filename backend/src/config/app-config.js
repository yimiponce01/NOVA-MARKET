import { getProductLimits } from './product-limits.js';

export const APP_ENVIRONMENTS = Object.freeze(['development', 'test', 'production']);
export const LOG_LEVELS = Object.freeze(['DEBUG', 'INFO', 'WARN', 'ERROR']);
export const PAYMENT_DRIVERS = Object.freeze(['disabled', 'mock', 'gateway']);
export const RECEIPT_DRIVERS = Object.freeze(['local', 'sunat_mock', 'sunat_prod']);

function parseEnum(raw, allowed, key, fallback, { caseMode = 'lower' } = {}) {
  const value = raw === undefined || raw === '' ? fallback : String(raw).trim();
  const normalized = caseMode === 'upper' ? value.toUpperCase() : value.toLowerCase();
  if (!allowed.includes(normalized)) {
    throw new Error(`${key} inválido. Valores permitidos: ${allowed.join(', ')}.`);
  }
  return normalized;
}

function parseIntInRange(raw, fallback, key, min, max) {
  const candidate = raw === undefined || raw === '' ? fallback : raw;
  const value = Number(candidate);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} debe ser un entero entre ${min} y ${max}.`);
  }
  return value;
}

function parseBooleanFlag(raw, fallback, key) {
  if (raw === undefined || raw === '') return fallback;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(`${key} debe ser 'true' o 'false'.`);
}

function parseOptionalUrl(raw, key, requireHttps = false) {
  if (!raw || !String(raw).trim()) return '';
  let parsed;
  try {
    parsed = new URL(String(raw).trim());
  } catch {
    throw new Error(`${key} debe ser una URL válida.`);
  }
  if (requireHttps && parsed.protocol !== 'https:') {
    throw new Error(`${key} debe usar HTTPS en producción.`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`${key} debe usar protocolo http o https.`);
  }
  return parsed.toString();
}

export function loadAppConfig(source = process.env) {
  const nodeEnv = parseEnum(source.NODE_ENV, APP_ENVIRONMENTS, 'NODE_ENV', 'development');
  const defaultLogLevel = nodeEnv === 'development' ? 'DEBUG' : 'INFO';
  const logLevel = parseEnum(source.LOG_LEVEL, LOG_LEVELS, 'LOG_LEVEL', defaultLogLevel, { caseMode: 'upper' });
  const port = parseIntInRange(source.PORT, 4000, 'PORT', 0, 65535);
  const dbPort = parseIntInRange(source.DB_PORT, 5432, 'DB_PORT', 1, 65535);
  const dbPoolMax = parseIntInRange(source.DB_POOL_MAX, 10, 'DB_POOL_MAX', 1, 100);
  const paymentDriver = parseEnum(source.PAYMENT_DRIVER, PAYMENT_DRIVERS, 'PAYMENT_DRIVER', 'disabled');
  const receiptDriver = parseEnum(source.RECEIPT_DRIVER, RECEIPT_DRIVERS, 'RECEIPT_DRIVER', 'local');
  const reportExport = parseBooleanFlag(source.FEATURE_REPORT_EXPORT, false, 'FEATURE_REPORT_EXPORT');

  if (nodeEnv === 'production' && logLevel === 'DEBUG') {
    throw new Error('LOG_LEVEL=DEBUG no está permitido en producción.');
  }
  if (nodeEnv === 'production' && paymentDriver === 'mock') {
    throw new Error('PAYMENT_DRIVER=mock no está permitido en producción.');
  }
  if (nodeEnv === 'production' && receiptDriver === 'sunat_mock') {
    throw new Error('RECEIPT_DRIVER=sunat_mock no está permitido en producción.');
  }
  if (nodeEnv === 'test' && (paymentDriver === 'gateway' || receiptDriver === 'sunat_prod')) {
    throw new Error('En test no se permiten proveedores externos reales (gateway / sunat_prod).');
  }

  const paymentGatewayUrl = parseOptionalUrl(
    source.PAYMENT_GATEWAY_URL,
    'PAYMENT_GATEWAY_URL',
    nodeEnv === 'production' && paymentDriver === 'gateway',
  );
  if (paymentDriver === 'gateway' && !paymentGatewayUrl) {
    throw new Error('PAYMENT_GATEWAY_URL es obligatorio cuando PAYMENT_DRIVER=gateway.');
  }

  const dbHost = source.DB_HOST || 'localhost';
  const dbName = source.DB_NAME || 'nova_market';
  const dbUser = source.DB_USER || 'nova_user';
  const dbPassword = source.DB_PASSWORD || '';
  const databaseUrl = source.DATABASE_URL || (dbPassword
    ? `postgresql://${encodeURIComponent(dbUser)}:${encodeURIComponent(dbPassword)}@${dbHost}:${dbPort}/${dbName}`
    : '');

  return {
    nodeEnv,
    port,
    logLevel,
    databaseUrl,
    databaseSsl: parseBooleanFlag(source.DATABASE_SSL, false, 'DATABASE_SSL'),
    dbPoolMax,
    dbHost,
    dbPort,
    dbName,
    dbUser,
    dbPassword,
    jwtSecret: source.JWT_SECRET,
    jwtExpiresIn: source.JWT_EXPIRES_IN || '8h',
    corsOrigins: (source.CORS_ORIGINS || 'http://localhost:5173')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    backupDir: source.BACKUP_DIR || '',
    paymentDriver,
    paymentGatewayUrl,
    paymentGatewayToken: source.PAYMENT_GATEWAY_TOKEN || '',
    receiptDriver,
    features: {
      reportExport,
    },
    productLimits: getProductLimits(source),
  };
}

export function assertConfigSecrets(config) {
  if (!config.databaseUrl && !config.dbPassword) {
    throw new Error('Configura DATABASE_URL o DB_PASSWORD en el entorno del backend.');
  }
  if (!config.jwtSecret || config.jwtSecret.length < 24) {
    throw new Error('JWT_SECRET es obligatorio y debe tener al menos 24 caracteres.');
  }
  if (config.paymentDriver === 'gateway' && !config.paymentGatewayToken) {
    throw new Error('PAYMENT_GATEWAY_TOKEN es obligatorio cuando PAYMENT_DRIVER=gateway.');
  }
}

export function getSafeConfigSummary(config) {
  return {
    nodeEnv: config.nodeEnv,
    port: config.port,
    logLevel: config.logLevel,
    dbHost: config.dbHost,
    dbPort: config.dbPort,
    dbName: config.dbName,
    databaseSsl: config.databaseSsl,
    dbPoolMax: config.dbPoolMax,
    paymentDriver: config.paymentDriver,
    receiptDriver: config.receiptDriver,
    features: { ...config.features },
    hasDatabaseUrl: Boolean(config.databaseUrl),
    hasJwtSecret: Boolean(config.jwtSecret),
    hasPaymentGatewayToken: Boolean(config.paymentGatewayToken),
  };
}
