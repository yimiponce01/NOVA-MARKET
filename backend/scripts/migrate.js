import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRuntimeEnv } from '../src/config/env.js';
import { closePool, getPool } from '../src/config/database.js';
import { runMigrations } from './migration-runner.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, 'database/migrations');
const mode = process.argv.includes('--check') ? 'check' : 'apply';

async function main() {
  const config = assertRuntimeEnv();
  if (config.dbTarget === 'supabase' && config.dbPort === 6543) {
    // El pooler en modo transacción no conserva el bloqueo de sesión.
    throw new Error('El migrador requiere una conexión de sesión: usa el puerto 5432 del pooler de Supabase o la conexión directa.');
  }
  const client = await getPool().connect();
  let broken;
  try {
    const result = await runMigrations({
      client,
      directory,
      mode,
      lockTimeoutMs: Number(process.env.MIGRATION_LOCK_TIMEOUT_MS) || 60_000,
    });
    if (mode === 'check') {
      console.log(JSON.stringify({
        destino: config.dbTarget,
        pendientes: result.pending,
        omitidas: result.skipped,
        sinHashRegistrado: result.backfilled,
        columnaChecksum: result.hasChecksum,
      }, null, 2));
    } else if (!result.applied.length) {
      console.log('Sin migraciones pendientes.');
    }
    if (result.backfilled.length && mode === 'apply') console.log(`Hash de referencia registrado: ${result.backfilled.join(', ')}`);
  } catch (error) {
    if (!error.code || /^(08|57P)/.test(error.code)) broken = error;
    throw error;
  } finally {
    client.release(broken);
  }
}

main().finally(closePool).catch((error) => {
  console.error(error.code === 'MIGRATION_LOCKED' || error.code?.startsWith?.('MIGRATION_') ? error.message : error);
  process.exitCode = 1;
});
