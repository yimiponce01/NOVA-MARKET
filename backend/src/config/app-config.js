import fs from 'node:fs';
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

export const DB_TARGETS = Object.freeze(['docker', 'supabase']);
const DOCKER_VARIABLES = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const missingTargetMessage = 'Configura DB_TARGET=docker (con DB_HOST, DB_PORT, DB_NAME, DB_USER y DB_PASSWORD) '
  + 'o DB_TARGET=supabase (con DATABASE_URL) en el entorno del backend.';

function emptyConnection() {
  return { host: '', port: 5432, database: '', user: '', password: '' };
}

function parseDatabaseUrl(raw, strict) {
  let parsed;
  try {
    parsed = new URL(String(raw).trim());
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || !parsed.pathname.slice(1)) {
      throw new Error('invalid database URL');
    }
  } catch {
    return invalid(strict, 'DATABASE_URL debe ser una URL PostgreSQL válida.', null);
  }
  if ([...parsed.searchParams.keys()].length) {
    // El SSL y demás opciones se controlan con variables explícitas para que
    // un parámetro como sslmode no sustituya en silencio la verificación.
    return invalid(strict, 'DATABASE_URL no debe incluir parámetros (?sslmode=…); usa DATABASE_SSL y DATABASE_SSL_CA_PATH.', null);
  }
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 5432,
    database: decodeURIComponent(parsed.pathname.slice(1)),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
  };
}

function toDatabaseUrl({ host, port, database, user, password }) {
  const hostPart = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${hostPart}:${port}/${encodeURIComponent(database)}`;
}

/**
 * Selección explícita del destino PostgreSQL.
 *  - docker:   solo DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD; DATABASE_URL se rechaza.
 *  - supabase: solo DATABASE_URL; las variables DB_* se ignoran.
 * Sin DB_TARGET, el modo estricto falla; el no estricto (imports de pruebas)
 * conserva la inferencia anterior sin abrir conexiones.
 */
function resolveDatabase(source, { strict, dbPort }) {
  const rawTarget = String(source.DB_TARGET || '').trim().toLowerCase();
  let dbTarget = rawTarget;
  if (!rawTarget) {
    if (strict) throw new Error(missingTargetMessage);
    dbTarget = source.DATABASE_URL ? 'supabase' : 'docker';
  } else if (!DB_TARGETS.includes(rawTarget)) {
    if (strict) throw new Error('DB_TARGET debe ser docker o supabase.');
    dbTarget = 'docker';
  }

  let connection = emptyConnection();
  if (dbTarget === 'docker') {
    if (source.DATABASE_URL) {
      invalid(strict, 'DB_TARGET=docker no admite DATABASE_URL; elimínala del entorno o usa DB_TARGET=supabase.', null);
    }
    const missing = DOCKER_VARIABLES.filter((name) => !String(source[name] ?? '').trim());
    if (missing.length) {
      invalid(strict, `DB_TARGET=docker requiere ${missing.join(', ')} (también se acepta DATABASE_URL o DB_PASSWORD solo con DB_TARGET=supabase).`, null);
    }
    connection = {
      host: String(source.DB_HOST || '').trim(),
      port: dbPort,
      database: String(source.DB_NAME || '').trim(),
      user: String(source.DB_USER || '').trim(),
      password: source.DB_PASSWORD || '',
    };
  } else {
    if (!source.DATABASE_URL) {
      invalid(strict, 'DB_TARGET=supabase requiere DATABASE_URL.', null);
    } else {
      connection = parseDatabaseUrl(source.DATABASE_URL, strict) || emptyConnection();
    }
  }

  const loopback = LOOPBACK_HOSTS.has(connection.host);
  const sslDefault = dbTarget === 'supabase';
  const databaseSsl = parseBoolean(source, 'DATABASE_SSL', sslDefault, strict);
  if (dbTarget === 'supabase' && !databaseSsl && connection.host && !loopback) {
    // Solo el stack local de Supabase CLI (127.0.0.1) puede prescindir de TLS.
    invalid(strict, 'DB_TARGET=supabase exige DATABASE_SSL=true para hosts remotos.', null);
  }
  const databaseSslCaPath = String(source.DATABASE_SSL_CA_PATH || '').trim();
  if (databaseSslCaPath && !databaseSsl) {
    invalid(strict, 'DATABASE_SSL_CA_PATH requiere DATABASE_SSL=true.', null);
  }
  if (databaseSslCaPath && strict && !fs.existsSync(databaseSslCaPath)) {
    throw new Error('DATABASE_SSL_CA_PATH no apunta a un archivo existente.');
  }

  const configured = Boolean(connection.host && connection.database && connection.user && connection.password);
  return {
    dbTarget,
    connection,
    databaseUrl: configured ? toDatabaseUrl(connection) : '',
    databaseSsl,
    databaseSslCaPath,
  };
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
  const reportExport = parseBoolean(source, 'FEATURE_REPORT_EXPORT', false, strict);
  const paymentDriver = String(source.PAYMENT_DRIVER || 'local-cash').toLowerCase();
  if (!paymentDrivers.has(paymentDriver)) {
    invalid(strict, 'PAYMENT_DRIVER no es compatible; valores admitidos: local-cash o disabled.', 'local-cash');
  }

  const database = resolveDatabase(source, { strict, dbPort });
  const { dbTarget, databaseUrl, databaseSsl, databaseSslCaPath } = database;
  const { host: dbHost, port: dbPortEffective, database: dbName, user: dbUser, password: dbPassword } = database.connection;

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
    if (!supabaseUrl || !supabaseAnonKey) throw new Error('Configura SUPABASE_URL y SUPABASE_ANON_KEY en el entorno del backend.');
  }

  return {
    nodeEnv,
    port,
    dbTarget,
    databaseUrl,
    databaseSsl,
    databaseSslCaPath,
    dbPoolMax,
    dbHost,
    dbPort: dbPortEffective,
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
    dbTarget: config.dbTarget,
    dbHost: config.dbHost,
    dbPort: config.dbPort,
    dbName: config.dbName,
    dbPoolMax: config.dbPoolMax,
    databaseSsl: config.databaseSsl,
    databaseSslCa: Boolean(config.databaseSslCaPath),
    databaseConfigured: Boolean(config.databaseUrl),
    supabaseConfigured: Boolean(config.supabaseUrl && config.supabaseAnonKey),
    supabaseAdminConfigured: Boolean(config.supabaseServiceRoleKey),
    reportExportEnabled: config.features.reportExport,
    paymentDriver: config.paymentDriver,
    productLimits: config.productLimits,
  };
}
