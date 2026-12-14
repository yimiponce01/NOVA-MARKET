import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/*
 * Ejecutor de migraciones de NOVA MARKET (H5).
 *  - Exclusión mutua con pg_advisory_lock en la misma sesión que aplica las
 *    migraciones; el bloqueo se libera siempre (también ante errores).
 *  - Integridad: cada archivo se compara con database/migrations/checksums.json
 *    y, una vez aplicado, con el hash guardado en schema_migration.checksum.
 *    Cualquier diferencia detiene la ejecución antes de aplicar nada.
 *  - Requisitos: una migración puede declarar relaciones obligatorias
 *    (-- nova:requires esquema.tabla). Si faltan, se detiene sin registrarla.
 *    003 es exclusiva de Supabase: sin auth.users se omite y no se registra.
 */

// Clave fija del bloqueo: ('NOVA', 'migrate').
export const MIGRATION_LOCK_KEY = Object.freeze([0x4e4f5641, 0x4d494752]);
export const MANIFEST_FILE = 'checksums.json';

/** Migraciones que solo aplican en un entorno: se omiten sin registrarse. */
export const ENVIRONMENT_ONLY = Object.freeze({
  '003_supabase_auth.sql': {
    relations: ['auth.users'],
    message: 'Omitida: 003_supabase_auth.sql (sin esquema auth de Supabase; el vínculo local lo aplica 007)',
  },
});

/** Requisitos de las migraciones históricas, que no se pueden editar. */
export const HISTORICAL_REQUIREMENTS = Object.freeze({
  '002_support_functions.sql': ['public.inventario', 'public.alerta_stock'],
  '004_sales_payment_idempotency.sql': ['public.pago'],
  '005_sale_creation_idempotency.sql': ['public.usuario', 'public.venta'],
  '006_customer_birthdays.sql': ['public.cliente'],
  '007_local_auth_profile_link.sql': ['public.usuario'],
});

export class MigrationError extends Error {
  constructor(code, message, details = []) {
    super(details.length ? `${message}\n - ${details.join('\n - ')}` : message);
    this.code = code;
    this.details = details;
  }
}

/** Normaliza BOM y finales de línea para que el hash no dependa de la plataforma (CRLF/LF). */
export function normalizeSql(content) {
  return String(content).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

export function checksumOf(content) {
  return crypto.createHash('sha256').update(normalizeSql(content), 'utf8').digest('hex');
}

/** Lee las directivas "-- nova:requires a.b, c.d" de la cabecera de una migración. */
export function parseRequirements(content) {
  const requirements = [];
  for (const line of normalizeSql(content).split('\n')) {
    const match = /^--\s*nova:requires\s+(.+)$/i.exec(line.trim());
    if (match) requirements.push(...match[1].split(/[\s,]+/).filter(Boolean));
  }
  return requirements;
}

export async function loadMigrations(directory) {
  const names = (await fs.readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  const manifest = JSON.parse(await fs.readFile(path.join(directory, MANIFEST_FILE), 'utf8'));
  const migrations = [];
  for (const name of names) {
    const sql = await fs.readFile(path.join(directory, name), 'utf8');
    migrations.push({
      name,
      sql,
      checksum: checksumOf(sql),
      expected: manifest[name] || null,
      requires: [...(HISTORICAL_REQUIREMENTS[name] || []), ...parseRequirements(sql)],
    });
  }
  return { migrations, manifest };
}

/** Comprueba archivos contra el manifiesto y contra lo registrado en la base. */
export function verifyIntegrity(migrations, manifest, applied) {
  const problems = [];
  const files = new Set(migrations.map((migration) => migration.name));
  for (const migration of migrations) {
    if (!migration.expected) problems.push(`${migration.name}: no figura en ${MANIFEST_FILE}`);
    else if (migration.expected !== migration.checksum) problems.push(`${migration.name}: el archivo no coincide con ${MANIFEST_FILE} (fue modificado)`);
  }
  for (const name of Object.keys(manifest)) {
    if (!files.has(name)) problems.push(`${name}: figura en ${MANIFEST_FILE} pero el archivo no existe`);
  }
  for (const [name, row] of applied) {
    const migration = migrations.find((item) => item.name === name);
    if (!migration) problems.push(`${name}: está registrada como aplicada pero el archivo no existe`);
    else if (row.checksum && row.checksum !== migration.checksum) problems.push(`${name}: difiere de la versión aplicada en esta base`);
  }
  return problems;
}

async function relationExists(client, relation) {
  return (await client.query('SELECT to_regclass($1) IS NOT NULL AS present', [relation])).rows[0].present;
}

async function readApplied(client, { create }) {
  if (create) {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migration (
      nombre VARCHAR(160) PRIMARY KEY,
      aplicado_en TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
    await client.query('ALTER TABLE schema_migration ADD COLUMN IF NOT EXISTS checksum VARCHAR(64)');
  }
  if (!(await relationExists(client, 'public.schema_migration'))) return { applied: new Map(), hasChecksum: false };
  const hasChecksum = (await client.query(`SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='schema_migration' AND column_name='checksum'`)).rowCount > 0;
  const rows = (await client.query(`SELECT nombre, ${hasChecksum ? 'checksum' : 'NULL::text AS checksum'} FROM schema_migration`)).rows;
  return { applied: new Map(rows.map((row) => [row.nombre, row])), hasChecksum };
}

async function acquireLock(client, lockTimeoutMs) {
  await client.query(`SET lock_timeout = ${Math.max(1, Math.trunc(lockTimeoutMs))}`);
  try {
    await client.query('SELECT pg_advisory_lock($1, $2)', MIGRATION_LOCK_KEY);
  } catch (error) {
    if (error.code === '55P03') {
      throw new MigrationError('MIGRATION_LOCKED', 'Otra ejecución del migrador mantiene el bloqueo; no se aplicó nada.');
    }
    throw error;
  } finally {
    await client.query('SET lock_timeout = 0').catch(() => {});
  }
}

/**
 * Ejecuta (mode 'apply') o solo comprueba (mode 'check', sin escrituras) las
 * migraciones con un único cliente de PostgreSQL.
 */
export async function runMigrations({ client, directory, mode = 'apply', lockTimeoutMs = 60_000, logger = console }) {
  const { migrations, manifest } = await loadMigrations(directory);
  const result = { applied: [], skipped: [], pending: [], backfilled: [], blocked: [] };

  if (mode === 'check') {
    await client.query('BEGIN READ ONLY');
    try {
      const { applied, hasChecksum } = await readApplied(client, { create: false });
      const problems = verifyIntegrity(migrations, manifest, applied);
      if (problems.length) throw new MigrationError('MIGRATION_CHECKSUM_MISMATCH', 'Migraciones modificadas o inconsistentes:', problems);
      for (const migration of migrations) {
        if (applied.has(migration.name)) {
          if (!applied.get(migration.name).checksum) result.backfilled.push(migration.name);
          continue;
        }
        const only = ENVIRONMENT_ONLY[migration.name];
        if (only && !(await Promise.all(only.relations.map((r) => relationExists(client, r)))).every(Boolean)) {
          result.skipped.push(migration.name);
          continue;
        }
        result.pending.push(migration.name);
      }
      result.hasChecksum = hasChecksum;
      return result;
    } finally {
      await client.query('ROLLBACK').catch(() => {});
    }
  }

  await acquireLock(client, lockTimeoutMs);
  try {
    const { applied } = await readApplied(client, { create: true });
    const problems = verifyIntegrity(migrations, manifest, applied);
    if (problems.length) throw new MigrationError('MIGRATION_CHECKSUM_MISMATCH', 'Migraciones modificadas o inconsistentes; no se aplicó nada:', problems);

    // Registros anteriores a H5 (sin hash): se fija el hash del archivo, ya validado contra el manifiesto.
    for (const [name, row] of applied) {
      if (row.checksum) continue;
      const migration = migrations.find((item) => item.name === name);
      await client.query('UPDATE schema_migration SET checksum=$2 WHERE nombre=$1 AND checksum IS NULL', [name, migration.checksum]);
      result.backfilled.push(name);
    }

    for (const migration of migrations) {
      if (applied.has(migration.name)) continue;
      const only = ENVIRONMENT_ONLY[migration.name];
      if (only) {
        const present = await Promise.all(only.relations.map((relation) => relationExists(client, relation)));
        if (!present.every(Boolean)) {
          logger.log(only.message);
          result.skipped.push(migration.name);
          continue;
        }
      }
      const missing = [];
      for (const relation of migration.requires) {
        if (!(await relationExists(client, relation))) missing.push(relation);
      }
      if (missing.length) {
        throw new MigrationError('MIGRATION_REQUIREMENT_MISSING', `${migration.name} requiere objetos inexistentes; no se aplicó:`, missing);
      }

      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query('INSERT INTO schema_migration(nombre, checksum) VALUES ($1, $2)', [migration.name, migration.checksum]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch((rollbackError) => {
          logger.error(`ROLLBACK de ${migration.name} falló: ${rollbackError.code || rollbackError.message}`);
        });
        error.migration = migration.name;
        throw error;
      }
      logger.log(`Aplicada: ${migration.name}`);
      result.applied.push(migration.name);
    }
    return result;
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1, $2)', MIGRATION_LOCK_KEY);
    } catch (error) {
      // Si la conexión se perdió, PostgreSQL ya liberó el bloqueo de sesión.
      logger.error(`No se pudo liberar el bloqueo del migrador: ${error.code || error.message}`);
    }
  }
}
