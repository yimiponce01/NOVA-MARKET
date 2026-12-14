import { assertRuntimeEnv } from '../src/config/env.js';
import { closePool, getPool } from '../src/config/database.js';
import { addDays, businessDate, isBusinessDate } from '../src/utils/business-time.js';
import { buildDemoPlan } from './demo-data/plan.js';
import {
  applyPlan, assertDemoSchema, batchCounts, classifyLegacy, DemoDataError, findBatch, LEGACY_LABEL, legacyCandidates,
  lockDemo, planConflicts, realDependencies, revertBatch, unclassifyLegacy, verifyBatch,
} from './demo-data/store.js';

/**
 * Generador de datos DEMO para el análisis comercial (independiente de Supabase Auth).
 *
 *   node scripts/demo-data.js plan     [--db-target=docker|supabase] [--label=..] [--seed=..] [--until=AAAA-MM-DD]
 *   node scripts/demo-data.js verify   [--label=..]
 *   node scripts/demo-data.js status
 *   node scripts/demo-data.js apply    --confirm=<base de datos> [--label=..] [--seed=..] [--until=..]
 *   node scripts/demo-data.js revert   --confirm=<base de datos> [--label=..]
 *   node scripts/demo-data.js classify-legacy   --confirm=<base de datos>
 *   node scripts/demo-data.js unclassify-legacy --confirm=<base de datos>
 *
 * plan, verify y status solo leen (transacción READ ONLY). Las demás escriben en
 * una única transacción con bloqueo propio y exigen --confirm con el nombre
 * exacto de la base de destino, para no escribir por accidente en otra.
 */
const DEFAULT_LABEL = 'DEMO-ANALITICA-2026';
const DEFAULT_SEED = 'nova-market-analitica';
const WRITE_COMMANDS = new Set(['apply', 'revert', 'classify-legacy', 'unclassify-legacy']);
const READ_COMMANDS = new Set(['plan', 'verify', 'status']);

function option(name) {
  const prefix = `--${name}=`;
  const value = process.argv.find((arg) => arg.startsWith(prefix));
  return value ? value.slice(prefix.length) : undefined;
}

function settings() {
  const today = businessDate();
  const until = option('until') || addDays(today, -1);
  if (!isBusinessDate(until)) throw new DemoDataError('--until debe ser AAAA-MM-DD.', 'DEMO_INVALID_OPTION');
  if (until >= today) throw new DemoDataError(`--until debe ser anterior a hoy (${today}) para no mezclar DEMO con las ventas del día.`, 'DEMO_INVALID_OPTION');
  const label = option('label') || DEFAULT_LABEL;
  if (!/^[A-Z0-9][A-Z0-9-]{2,59}$/.test(label) || label === LEGACY_LABEL) {
    throw new DemoDataError('--label debe tener 3-60 caracteres A-Z, 0-9 o guion y no puede ser el lote heredado.', 'DEMO_INVALID_OPTION');
  }
  return { label, seed: option('seed') || DEFAULT_SEED, until, confirm: option('confirm') };
}

async function target(db, config) {
  const row = (await db.query('SELECT current_database() AS database, current_user AS "user", version() AS version')).rows[0];
  return { destino: config.dbTarget, host: config.dbHost, puerto: config.dbPort, base: row.database, usuario: row.user, servidor: row.version.split(' ').slice(0, 2).join(' ') };
}

const print = (value) => console.log(JSON.stringify(value, null, 2));

async function run(command) {
  const config = assertRuntimeEnv();
  const options = settings();
  const client = await getPool().connect();
  let broken;
  try {
    const where = await target(client, config);
    if (WRITE_COMMANDS.has(command) && options.confirm !== where.base) {
      throw new DemoDataError(`Escritura no confirmada. Destino: ${where.destino} ${where.host}:${where.puerto}/${where.base}. Repite con --confirm=${where.base} si es correcto.`, 'DEMO_NOT_CONFIRMED');
    }
    await client.query(READ_COMMANDS.has(command) ? 'BEGIN READ ONLY' : 'BEGIN');
    try {
      if (WRITE_COMMANDS.has(command)) await lockDemo(client);
      await assertDemoSchema(client);
      const result = await execute(command, client, options);
      await client.query('COMMIT');
      print({ destino: where, comando: command, ...result });
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => { broken = rollbackError; });
      throw error;
    }
  } catch (error) {
    if (!broken && (!error.code || /^(08|57P)/.test(error.code))) broken = error;
    throw error;
  } finally {
    client.release(broken);
  }
}

async function execute(command, db, { label, seed, until }) {
  if (command === 'status') {
    const batches = (await db.query(`SELECT id_lote_demo AS id, etiqueta AS label, tipo AS type, semilla AS seed, creado_en AS "createdAt"
      FROM public.lote_datos_demo ORDER BY id_lote_demo`)).rows;
    for (const batch of batches) batch.counts = await batchCounts(db, batch.id);
    return { lotes: batches, heredadoPendiente: await legacyCandidates(db) };
  }
  if (command === 'classify-legacy' || command === 'unclassify-legacy') {
    const result = command === 'classify-legacy' ? await classifyLegacy(db) : await unclassifyLegacy(db);
    return { lote: result.batch?.label || null, filasActualizadas: result.updated, nota: 'Solo cambia id_lote_demo; el contenido comercial no se modifica.' };
  }

  const existing = await findBatch(db, label);
  if (command === 'plan') {
    const plan = buildDemoPlan({ seed, until });
    return {
      lote: label,
      yaAplicado: Boolean(existing),
      semilla: seed,
      hasta: until,
      resumen: plan.summary,
      conflictos: existing ? [] : await planConflicts(db, plan),
      heredadoPendiente: await legacyCandidates(db),
    };
  }
  if (command === 'verify') {
    if (!existing) throw new DemoDataError(`No existe el lote ${label}.`, 'DEMO_BATCH_NOT_FOUND');
    const verification = await verifyBatch(db, existing);
    return { lote: label, conteos: await batchCounts(db, existing.id), dependenciasReales: await realDependencies(db, existing.id), ...verification, correcto: !verification.failures.length };
  }
  if (command === 'apply') {
    if (existing) {
      // Idempotente: un lote ya aplicado no se duplica.
      return { lote: label, aplicado: false, motivo: 'El lote ya existe; no se insertó nada.', conteos: await batchCounts(db, existing.id) };
    }
    const plan = buildDemoPlan({ seed, until });
    const conflicts = await planConflicts(db, plan);
    if (conflicts.length) throw new DemoDataError(`Conflictos con datos existentes: ${conflicts.join(' | ')}`, 'DEMO_CONFLICT');
    const applied = await applyPlan(db, plan, { label, description: `Datos DEMO ficticios para análisis comercial (semilla ${seed}, hasta ${until}).` });
    const batch = await findBatch(db, label);
    const verification = await verifyBatch(db, batch);
    if (verification.failures.length) {
      throw new DemoDataError(`La verificación falló; se revierte la transacción: ${verification.failures.join(' | ')}`, 'DEMO_VERIFY_FAILED');
    }
    return { lote: label, aplicado: true, resumen: plan.summary, ...applied, conteos: await batchCounts(db, batch.id) };
  }
  if (command === 'revert') {
    if (!existing) return { lote: label, revertido: false, motivo: 'El lote no existe; no se eliminó nada.' };
    return { lote: label, revertido: true, eliminadas: await revertBatch(db, existing) };
  }
  throw new DemoDataError(`Comando desconocido: ${command}`, 'DEMO_INVALID_OPTION');
}

const command = process.argv[2];
if (!WRITE_COMMANDS.has(command) && !READ_COMMANDS.has(command)) {
  console.error('Uso: node scripts/demo-data.js <plan|verify|status|apply|revert|classify-legacy|unclassify-legacy> [--db-target=docker|supabase] [--confirm=<base>] [--label=..] [--seed=..] [--until=AAAA-MM-DD]');
  process.exitCode = 1;
} else {
  run(command).finally(closePool).catch((error) => {
    console.error(error instanceof DemoDataError ? `${error.code}: ${error.message}` : error);
    process.exitCode = 1;
  });
}
