import pg from 'pg';
import { env } from './env.js';

let pool;

export function getPool() {
  if (!pool) {
    const poolConfig = {
      max: env.dbPoolMax ?? 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    };

    if (env.databaseUrl) {
      poolConfig.connectionString = env.databaseUrl;

      if (env.databaseSsl) {
        poolConfig.ssl = {
          rejectUnauthorized: false,
        };
      }
    } else {
      poolConfig.host = env.dbHost;
      poolConfig.port = env.dbPort;
      poolConfig.database = env.dbName;
      poolConfig.user = env.dbUser;
      poolConfig.password = env.dbPassword;
    }

    pool = new pg.Pool(poolConfig);
  }

  return pool;
}

export function setPool(nextPool) {
  pool = nextPool;
}

export function query(text, params = []) {
  return getPool().query(text, params);
}

export async function transaction(work) {
  const client = await getPool().connect();

  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (pool?.end) await pool.end();
  pool = undefined;
}