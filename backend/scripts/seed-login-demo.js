import { assertRuntimeEnv, env } from '../src/config/env.js';
import { closePool, getPool } from '../src/config/database.js';
import { seedLoginDemoUser } from '../src/services/seed.service.js';

async function main() {
  assertRuntimeEnv();
  if (!process.env.LOGIN_DEMO_PASSWORD) {
    throw new Error('LOGIN_DEMO_PASSWORD debe proporcionarse de forma temporal para crear la cuenta demo.');
  }

  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT pg_advisory_xact_lock(hashtext('nova-market-admin-login-demo-v1'))");
    const account = await seedLoginDemoUser(db, {
      password: process.env.LOGIN_DEMO_PASSWORD,
      nodeEnv: env.nodeEnv,
    });
    await db.query('COMMIT');
    console.log(`Cuenta demo ${account.action}: ${account.email} (rol ADMINISTRADOR).`);
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

main().catch((error) => {
  console.error(`No se pudo preparar la cuenta demo: ${error.message}`);
  process.exitCode = 1;
}).finally(closePool);
