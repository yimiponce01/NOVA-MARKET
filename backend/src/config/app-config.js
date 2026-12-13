import { getProductLimits } from './product-limits.js';

const environments = new Set(['development', 'test', 'production']);
const paymentDrivers = new Set(['local-cash', 'disabled']);
const keyPattern = /^sb_publishable_[A-Za-z0-9_-]{16,}$/;
const legacyAnonPattern = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function invalid(strict, message, fallback) {
  if (strict) throw new Error(message);
  return fallback;
}

function parseInteger(source, name, fallback, min, max, strict) {
  const raw = source[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    return invalid(strict, `${name} debe ser un entero entre ${min} y ${max}.`, fallback);
  }
  return value;
}

function parseBoolean(source, name, fallback, strict) {
  const raw = source[name];
  if (raw === undefined || raw === '') return fallback;
  if (String(raw).toLowerCase() === 'true') return true;
  if (String(raw).toLowerCase() === 'false') return false;
  return invalid(strict, `${name} debe ser 'true' o 'false'.`, fallback);
}

function parseUrl(raw, name, { strict, fallback = '', requireHttps = false } = {}) {
  if (!raw) return fallback;
  try {
    const parsed = new URL(String(raw).trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
    if (requireHttps && parsed.protocol !== 'https:') throw new Error('https');
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return invalid(strict, `${name} debe ser una URL HTTP/HTTPS válida${requireHttps ? ' y usar HTTPS en producción' : ''}.`, fallback);
  }
}

function parseProductLimits(source, strict) {
  try {
    return getProductLimits(source);
  } catch (error) {
    if (strict) throw error;
    return getProductLimits({});
  }
}

/** Parses and validates runtime configuration without exposing secret values. */
export function loadAppConfig(source = process.env, { strict = true } = {}) {
  const rawEnvironment = source.NODE_ENV || 'development';
  const nodeEnv = environments.has(String(rawEnvironment).toLowerCase())
    ? String(rawEnvironment).toLowerCase()
    : invalid(strict, 'NODE_ENV debe ser development, test o production.', 'development');
  const port = parseInteger(source, 'PORT', 4000, nodeEnv === 'test' ? 0 : 1, 65535, strict);
  const dbPort = parseInteger(source, 'DB_PORT', 5432, 1, 65535, strict);
  const dbPoolMax = parseInteger(source, 'DB_POOL_MAX', 10, 1, 100, strict);
  const databaseSsl = parseBoolean(source, 'DATABASE_SSL', false, strict);
  const reportExport = parseBoolean(source, 'FEATURE_REPORT_EXPORT', false, strict);
  const paymentDriver = String(source.PAYMENT_DRIVER || 'local-cash').toLowerCase();
  if (!paymentDrivers.has(paymentDriver)) {
    invalid(strict, 'PAYMENT_DRIVER no es compatible; valores admitidos: local-cash o disabled.', 'local-cash');
  }

  const dbHost = source.DB_HOST || 'localhost';
  const dbName = source.DB_NAME || 'nova_market';
  const dbUser = source.DB_USER || 'nova_user';
  const dbPassword = source.DB_PASSWORD || '';
  let databaseUrl = source.DATABASE_URL || '';
  if (databaseUrl) {
    try {
      const parsed = new URL(databaseUrl);
      if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || !parsed.pathname.slice(1)) {
        throw new Error('invalid database URL');
      }
    } catch {
      databaseUrl = invalid(strict, 'DATABASE_URL debe ser una URL PostgreSQL válida.', '');
    }
  } else if (dbPassword) {
    databaseUrl = `postgresql://${encodeURIComponent(dbUser)}:${encodeURIComponent(dbPassword)}@${dbHost}:${dbPort}/${encodeURIComponent(dbName)}`;
  }

  const supabaseUrl = parseUrl(source.SUPABASE_URL, 'SUPABASE_URL', {
    strict,
    requireHttps: nodeEnv === 'production',
  });
  const supabaseAnonKey = source.SUPABASE_PUBLISHABLE_KEY || source.SUPABASE_ANON_KEY || '';
  if (supabaseAnonKey && !keyPattern.test(supabaseAnonKey) && !legacyAnonPattern.test(supabaseAnonKey)) {
    invalid(strict, 'SUPABASE_PUBLISHABLE_KEY/SUPABASE_ANON_KEY tiene un formato no reconocido.', '');
  }

  const corsRaw = source.CORS_ORIGINS || 'http://localhost:5173';
  const corsOrigins = String(corsRaw).split(',').map((item) => item.trim()).filter(Boolean);
  for (const origin of corsOrigins) {
    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin.replace(/\/$/, '')) throw new Error('invalid origin');
    } catch {
      invalid(strict, 'CORS_ORIGINS debe contener orígenes HTTP/HTTPS válidos separados por comas.', null);
    }
  }

  if (strict) {
    if (!databaseUrl && !dbPassword) throw new Error('Configura DATABASE_URL o DB_PASSWORD en el entorno del backend.');
    if (!supabaseUrl || !supabaseAnonKey) throw new Error('Configura SUPABASE_URL y SUPABASE_ANON_KEY en el entorno del backend.');
  }

  return {
    nodeEnv,
    port,
    databaseUrl,
    databaseSsl,
    dbPoolMax,
    dbHost,
    dbPort,
    dbName,
    dbUser,
    dbPassword,
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey: source.SUPABASE_SERVICE_ROLE_KEY || '',
    corsOrigins,
    backupDir: source.BACKUP_DIR || '',
    features: { reportExport },
    paymentDriver: paymentDrivers.has(paymentDriver) ? paymentDriver : 'local-cash',
    productLimits: parseProductLimits(source, strict),
  };
}

export function getSafeConfigSummary(config) {
  return {
    nodeEnv: config.nodeEnv,
    port: config.port,
    dbHost: config.dbHost,
    dbPort: config.dbPort,
    dbName: config.dbName,
    dbPoolMax: config.dbPoolMax,
    databaseSsl: config.databaseSsl,
    databaseConfigured: Boolean(config.databaseUrl || config.dbPassword),
    supabaseConfigured: Boolean(config.supabaseUrl && config.supabaseAnonKey),
    supabaseAdminConfigured: Boolean(config.supabaseServiceRoleKey),
    reportExportEnabled: config.features.reportExport,
    paymentDriver: config.paymentDriver,
    productLimits: config.productLimits,
  };
}
