import fs from 'node:fs';
import pg from 'pg';
import { env } from './env.js';

/*
 * Semántica temporal (H2). Las columnas históricas son TIMESTAMP sin zona y
 * se llenan con NOW() en una sesión UTC: guardan la hora UTC "de pared".
 *  - Al leer, se interpretan como UTC (antes se tomaban como hora del proceso,
 *    America/Lima, y se desplazaban +5 h al serializarse).
 *  - Las fechas JS enviadas como parámetro se serializan en UTC, de modo que
 *    un valor leído y reenviado (p. ej. el turno de caja) conserva su valor.
 *  - Las columnas DATE se devuelven como 'AAAA-MM-DD' (sin hora ni zona).
 */
export const PG_TYPE_TIMESTAMP = 1114;
export const PG_TYPE_DATE = 1082;

export function parseUtcTimestamp(value) {
  if (value === null || value === undefined) return value;
  if (value === 'infinity') return Infinity;
  if (value === '-infinity') return -Infinity;
  const date = new Date(`${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? value : date;
}

/*
 * Identificadores (H8). Los ids BIGSERIAL (venta, pago, comprobante, detalle, movimiento...)
 * y COUNT(*) son INT8; node-pg los devolvía como texto y la API mezclaba "12" y 12.
 * Convención: todo INT8 se entrega como número JavaScript. Si un valor superara
 * Number.MAX_SAFE_INTEGER (2^53 − 1) se lanza un error en vez de perder precisión.
 * NUMERIC (importes) sigue llegando como texto y se convierte donde corresponde.
 */
export const PG_TYPE_INT8 = 20;

export function parseInt8(value) {
  if (value === null || value === undefined) return value;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new RangeError(`Valor BIGINT fuera del rango seguro de JavaScript: ${value}`);
  }
  return parsed;
}

pg.types.setTypeParser(PG_TYPE_INT8, parseInt8);
pg.types.setTypeParser(PG_TYPE_TIMESTAMP, parseUtcTimestamp);
pg.types.setTypeParser(PG_TYPE_DATE, (value) => value);
pg.defaults.parseInputDatesAsUTC = true;

const CONNECTION_ERROR_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH',
  '57P01', '57P02', '57P03', // admin_shutdown, crash_shutdown, cannot_connect_now
  '08000', '08001', '08003', '08004', '08006', // connection_exception
]);
const CONNECTION_ERROR_PATTERN = /connection terminated|connection.*(closed|ended)|client has encountered a connection error|not queryable/i;

export function isConnectionError(error) {
  if (!error) return false;
  return CONNECTION_ERROR_CODES.has(error.code) || CONNECTION_ERROR_PATTERN.test(String(error.message || ''));
}

/** Describe un error de base de datos sin credenciales (para logs). */
export function describeDbError(error) {
  const message = String(error?.message || error || 'error desconocido')
    .replace(/postgres(?:ql)?:\/\/[^\s@/]+@/gi, 'postgresql://***@');
  return error?.code ? `${error.code}: ${message}` : message;
}

/**
 * Fija UTC en cada sesión nueva antes de entregarla: NOW() escribe la misma hora
 * en Docker y en Supabase. pg-pool espera esta promesa y, si falla, cierra el
 * cliente y devuelve el error en lugar de usar una conexión sin configurar.
 */
export async function pinSessionTimeZone(client) {
  await client.query("SET TIME ZONE 'UTC'");
}

/** Construye la configuración del pool a partir de la configuración validada. */
export function buildPoolConfig(config, { readFile = fs.readFileSync } = {}) {
  if (!config.dbHost || !config.dbName || !config.dbUser || !config.dbPassword) {
    throw new Error('La conexión PostgreSQL no está configurada: revisa DB_TARGET y sus variables.');
  }
  const poolConfig = {
    host: config.dbHost,
    port: config.dbPort,
    database: config.dbName,
    user: config.dbUser,
    password: config.dbPassword,
    max: config.dbPoolMax ?? 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    keepAlive: true,
    application_name: 'nova-market-backend',
    ssl: false,
    onConnect: pinSessionTimeZone,
  };
  if (config.databaseSsl) {
    // Verificación completa del certificado y del nombre del host.
    poolConfig.ssl = { rejectUnauthorized: true };
    if (config.databaseSslCaPath) {
      try {
        poolConfig.ssl.ca = readFile(config.databaseSslCaPath, 'utf8');
      } catch (error) {
        throw new Error(`No se pudo leer DATABASE_SSL_CA_PATH (${error.code || 'error'}).`);
      }
    }
  }
  return poolConfig;
}

/**
 * Manejadores del pool: un cliente inactivo que se cae (reinicio de Docker,
 * cierre del pooler de Supabase) emite 'error'; pg ya lo retira del pool y
 * sin este manejador el proceso terminaría.
 */
export function attachPoolHandlers(target, logger = console) {
  target.on('error', (error) => {
    logger.error(`[db] Conexión inactiva descartada: ${describeDbError(error)}`);
  });
  return target;
}

let pool;

export function getPool() {
  if (!pool) {
    pool = attachPoolHandlers(new pg.Pool(buildPoolConfig(env)));
  }
  return pool;
}

export function setPool(nextPool) {
  pool = nextPool;
}

export function query(text, params = []) {
  return getPool().query(text, params);
}

/**
 * Ejecuta `work` en una transacción.
 *  - Siempre relanza el error original (un fallo de ROLLBACK no lo reemplaza).
 *  - Si la conexión falló o el ROLLBACK no pudo ejecutarse, el cliente se
 *    destruye (release(error)) en lugar de volver al pool.
 */
export async function transaction(work, { logger = console } = {}) {
  const client = await getPool().connect();
  let brokenConnection = null;
  const onClientError = (error) => { brokenConnection = error; };
  client.on?.('error', onClientError);

  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (!brokenConnection && isConnectionError(error)) brokenConnection = error;
    if (!brokenConnection) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        brokenConnection = rollbackError;
        logger.error(`[db] Falló el ROLLBACK; la conexión se descarta: ${describeDbError(rollbackError)}`);
      }
    }
    throw error;
  } finally {
    client.removeListener?.('error', onClientError);
    if (brokenConnection) client.release(brokenConnection instanceof Error ? brokenConnection : new Error('Conexión inválida'));
    else client.release();
  }
}

export async function closePool() {
  if (pool?.end) await pool.end();
  pool = undefined;
}
