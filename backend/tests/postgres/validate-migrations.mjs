import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Valida el migrador (H5) y las migraciones 008 (H1/H7) y 009 (H6) en
// PostgreSQL 16 aislado. Crea bases y roles desechables en el contenedor de
// pruebas (127.0.0.1:55432) y los elimina al terminar.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');
const connection = new URL(databaseUrl);
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');
assert.equal(decodeURIComponent(connection.username), 'nova_market_test_user', 'Refusing to use a non-test database user.');

process.env.DOTENV_CONFIG_PATH = path.join(process.cwd(), '.env.validate-migrations-missing');
const { runMigrations, MIGRATION_LOCK_KEY, checksumOf } = await import('../../scripts/migration-runner.js');

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const migrationsDir = path.join(backendRoot, 'database', 'migrations');
const suffix = `${process.pid}`;
const databases = { a: `nova_mig_a_${suffix}`, b: `nova_mig_b_${suffix}`, p: `nova_mig_p_${suffix}` };
const ownerRole = `nova_mig_owner_${suffix}`;
const otherRole = `nova_mig_other_${suffix}`;
const ownerPassword = crypto.randomBytes(18).toString('hex');
const apiRoles = ['anon', 'authenticated', 'service_role'];
const createdApiRoles = [];
const tempDirs = [];
const silent = { log() {}, error() {} };
const NOVA_TABLES = ['rol', 'usuario', 'cliente', 'categoria', 'producto', 'inventario', 'movimiento_inventario', 'alerta_stock',
  'proveedor', 'orden_compra', 'detalle_orden_compra', 'lote', 'caja', 'cierre_caja', 'venta', 'detalle_venta', 'pago',
  'comprobante', 'reporte', 'auditoria', 'configuracion', 'respaldo', 'venta_idempotencia', 'felicitacion_cumpleanos', 'schema_migration'];

const urlFor = (database, user = null, password = null) => {
  const url = new URL(databaseUrl);
  url.pathname = `/${database}`;
  if (user) { url.username = user; url.password = password; }
  return url.toString();
};
async function connect(database, user, password) {
  const client = new pg.Client({ connectionString: urlFor(database, user, password) });
  await client.connect();
  return client;
}
async function withClient(database, work, user, password) {
  const client = await connect(database, user, password);
  try { return await work(client); } finally { await client.end(); }
}

/** Copia de las migraciones hasta 009 por defecto (opcionalmente filtrada o alterada) con su manifiesto.
 * Este validador cubre 008/009; 010 y 011 se validan en validate-analytics-migrations.mjs. */
async function migrationDir({ upTo = '009', transform = {}, extra = {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-mig-'));
  tempDirs.push(dir);
  const manifest = JSON.parse(await fs.readFile(path.join(migrationsDir, 'checksums.json'), 'utf8'));
  const subset = {};
  for (const name of Object.keys(manifest).filter((file) => file.slice(0, 3) <= upTo)) {
    let sql = await fs.readFile(path.join(migrationsDir, name), 'utf8');
    if (transform[name]) sql = transform[name](sql);
    await fs.writeFile(path.join(dir, name), sql);
    subset[name] = manifest[name];
  }
  for (const [name, sql] of Object.entries(extra)) {
    await fs.writeFile(path.join(dir, name), sql);
    subset[name] = checksumOf(sql);
  }
  await fs.writeFile(path.join(dir, 'checksums.json'), JSON.stringify(subset, null, 2));
  return dir;
}

const migrate = (client, directory, options = {}) => runMigrations({ client, directory, logger: silent, ...options });
const registered = async (client) => (await client.query('SELECT nombre FROM schema_migration ORDER BY nombre')).rows.map((r) => r.nombre);

async function seedInventory(client, tag) {
  const category = (await client.query(`INSERT INTO categoria(nombre) VALUES ($1) RETURNING id_categoria`, [`${tag} cat`])).rows[0].id_categoria;
  const product = (await client.query(`INSERT INTO producto(id_categoria,codigo_barra,nombre,precio_venta,stock_minimo)
    VALUES ($1,$2,$3,10,5) RETURNING id_producto`, [category, `${tag}-P`, `${tag} producto`])).rows[0].id_producto;
  return product;
}

// ---------------------------------------------------------------------------
// Escenario A: PostgreSQL estándar (Docker), migrador superusuario, sin roles de Supabase.
async function scenarioDocker() {
  await withClient(databases.a, async (client) => {
    const first = await migrate(client, await migrationDir({ upTo: '007' }));
    assert.deepEqual(first.applied, ['001_initial_schema.sql', '002_support_functions.sql', '004_sales_payment_idempotency.sql',
      '005_sale_creation_idempotency.sql', '006_customer_birthdays.sql', '007_local_auth_profile_link.sql']);
    assert.deepEqual(first.skipped, ['003_supabase_auth.sql']);

    // H7 antes de 008: una tabla temporal suplanta a public.alerta_stock dentro del trigger.
    const product = await seedInventory(client, 'H7A');
    await client.query('SET search_path = pg_temp, public');
    await client.query('CREATE TEMP TABLE alerta_stock (LIKE public.alerta_stock INCLUDING DEFAULTS)');
    await client.query('INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES ($1,0,5)', [product]);
    const hijacked = (await client.query('SELECT count(*)::int AS n FROM pg_temp.alerta_stock')).rows[0].n;
    assert.equal(hijacked, 1, 'antes de 008 el trigger escribe en la tabla temporal (vulnerable)');
    await client.query('DROP TABLE pg_temp.alerta_stock');
    await client.query('RESET search_path');
    console.log('H7 ANTES: search_path manipulable -> alerta escrita en pg_temp.alerta_stock');

    // Índice equivalente con otro nombre: 009 no debe duplicarlo.
    await client.query('CREATE INDEX custom_comprobante_venta ON comprobante(id_venta)');

    const second = await migrate(client, await migrationDir());
    assert.deepEqual(second.applied, ['008_api_privileges_hardening.sql', '009_performance_indexes.sql']);
    assert.deepEqual(second.skipped, ['003_supabase_auth.sql']);
    const indexes = (await client.query(`SELECT indexname FROM pg_indexes WHERE schemaname='public'
      AND indexname IN ('idx_pago_venta','idx_comprobante_venta','idx_venta_estado_fecha','idx_mov_fecha','custom_comprobante_venta') ORDER BY 1`)).rows.map((r) => r.indexname);
    assert.deepEqual(indexes, ['custom_comprobante_venta', 'idx_mov_fecha', 'idx_pago_venta', 'idx_venta_estado_fecha']);
    console.log('H6 DUPLICADOS: comprobante(id_venta) ya cubierto por custom_comprobante_venta -> idx_comprobante_venta omitido');

    const countIndexes = async () => (await client.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public'`)).rows[0].n;
    const indexCount = await countIndexes();
    const rerun = await migrate(client, await migrationDir());
    assert.deepEqual([rerun.applied, rerun.skipped], [[], ['003_supabase_auth.sql']]);
    assert.equal(await countIndexes(), indexCount, 'la reejecución no crea índices');
    // Reaplicar 009 directamente (p. ej. restauración parcial) tampoco duplica índices.
    await client.query(await fs.readFile(path.join(migrationsDir, '009_performance_indexes.sql'), 'utf8'));
    assert.equal(await countIndexes(), indexCount, '009 es idempotente');
    const check = await migrate(client, await migrationDir(), { mode: 'check' });
    assert.deepEqual([check.pending, check.skipped], [[], ['003_supabase_auth.sql']]);
    console.log('REEJECUCIÓN: 0 aplicadas; modo --check sin pendientes');

    // H7 después de 008.
    const config = (await client.query(`SELECT array_to_string(proconfig, ';') AS cfg FROM pg_proc WHERE proname='nova_actualizar_alerta_stock'`)).rows[0].cfg;
    assert.equal(config, 'search_path=pg_catalog, public, pg_temp');
    const product2 = await seedInventory(client, 'H7B');
    await client.query('SET search_path = pg_temp, public');
    await client.query('CREATE TEMP TABLE alerta_stock (LIKE public.alerta_stock INCLUDING DEFAULTS)');
    await client.query('INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES ($1,0,5)', [product2]);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM pg_temp.alerta_stock')).rows[0].n, 0);
    assert.equal((await client.query(`SELECT tipo_alerta FROM public.alerta_stock WHERE id_producto=$1`, [product2])).rows[0].tipo_alerta, 'AGOTADO');
    await client.query('DROP TABLE pg_temp.alerta_stock');
    await client.query('RESET search_path');
    // Reglas intactas: stock bajo crea STOCK_MINIMO; sin duplicar alerta pendiente; stock suficiente no crea alerta.
    const product3 = await seedInventory(client, 'H7C');
    await client.query('INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES ($1,20,5)', [product3]);
    await client.query('UPDATE inventario SET stock_actual=3 WHERE id_producto=$1', [product3]);
    await client.query('UPDATE inventario SET stock_actual=2 WHERE id_producto=$1', [product3]);
    assert.deepEqual((await client.query('SELECT tipo_alerta FROM alerta_stock WHERE id_producto=$1', [product3])).rows.map((r) => r.tipo_alerta), ['STOCK_MINIMO']);
    console.log('H7 DESPUÉS: search_path fijo; alerta en public.alerta_stock; reglas del trigger intactas');

    const rls = (await client.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity AND c.relname = ANY($1)`, [NOVA_TABLES])).rows[0].n;
    assert.equal(rls, NOVA_TABLES.length);
    console.log(`H1 DOCKER: RLS activo en ${rls} tablas; sin roles de Supabase, solo se revocó PUBLIC`);

    // --- Integridad (hashes) ---
    const before = await registered(client);
    await assert.rejects(migrate(client, await migrationDir({ transform: { '001_initial_schema.sql': (sql) => `${sql}\n-- cambio no autorizado\n` } })),
      (error) => error.code === 'MIGRATION_CHECKSUM_MISMATCH' && /001_initial_schema\.sql/.test(error.message));
    const crlf = await migrate(client, await migrationDir({ transform: { '001_initial_schema.sql': (sql) => sql.replace(/\r?\n/g, '\r\n') } }));
    assert.deepEqual(crlf.applied, [], 'CRLF/LF no se considera modificación');

    const correct = (await client.query(`SELECT checksum FROM schema_migration WHERE nombre='002_support_functions.sql'`)).rows[0].checksum;
    await client.query(`UPDATE schema_migration SET checksum=repeat('0',64) WHERE nombre='002_support_functions.sql'`);
    await assert.rejects(migrate(client, await migrationDir()), (error) => error.code === 'MIGRATION_CHECKSUM_MISMATCH' && /difiere de la versión aplicada/.test(error.message));
    await client.query(`UPDATE schema_migration SET checksum=$1 WHERE nombre='002_support_functions.sql'`, [correct]);

    await client.query(`UPDATE schema_migration SET checksum=NULL WHERE nombre='004_sales_payment_idempotency.sql'`);
    const backfill = await migrate(client, await migrationDir());
    assert.deepEqual(backfill.backfilled, ['004_sales_payment_idempotency.sql']);
    assert.equal((await client.query(`SELECT checksum FROM schema_migration WHERE nombre='004_sales_payment_idempotency.sql'`)).rows[0].checksum,
      checksumOf(await fs.readFile(path.join(migrationsDir, '004_sales_payment_idempotency.sql'), 'utf8')));
    console.log('HASHES: archivo alterado rechazado; hash registrado distinto rechazado; CRLF aceptado; registro antiguo sin hash completado');

    // --- Requisitos ---
    await assert.rejects(migrate(client, await migrationDir({ extra: { '010_requires_missing.sql': '-- nova:requires public.no_existe\nCREATE TABLE debe_no_existir(x int);\n' } })),
      (error) => error.code === 'MIGRATION_REQUIREMENT_MISSING' && /public\.no_existe/.test(error.message));
    assert.equal((await client.query(`SELECT to_regclass('public.debe_no_existir') IS NULL AS ok`)).rows[0].ok, true);

    // --- Error en una migración: ROLLBACK y liberación del bloqueo ---
    await assert.rejects(migrate(client, await migrationDir({ extra: { '010_broken.sql': 'CREATE TABLE parte_aplicada(x int);\nSELECT 1/0;\n' } })),
      (error) => error.code === '22012' && error.migration === '010_broken.sql');
    assert.equal((await client.query(`SELECT to_regclass('public.parte_aplicada') IS NULL AS ok`)).rows[0].ok, true);
    assert.deepEqual(await registered(client), before);
    await withClient(databases.a, async (other) => {
      assert.equal((await other.query('SELECT pg_try_advisory_lock($1,$2) AS ok', MIGRATION_LOCK_KEY)).rows[0].ok, true, 'bloqueo liberado tras el error');
      await other.query('SELECT pg_advisory_unlock($1,$2)', MIGRATION_LOCK_KEY);
    });
    console.log('REQUISITOS Y ERRORES: requisito ausente rechazado; migración fallida revertida sin registrar; bloqueo liberado');

    // --- Bloqueo ocupado ---
    await withClient(databases.a, async (holder) => {
      await holder.query('SELECT pg_advisory_lock($1,$2)', MIGRATION_LOCK_KEY);
      await assert.rejects(migrate(client, await migrationDir(), { lockTimeoutMs: 300 }), (error) => error.code === 'MIGRATION_LOCKED');
      await holder.query('SELECT pg_advisory_unlock($1,$2)', MIGRATION_LOCK_KEY);
    });
    assert.equal((await client.query(`SELECT current_setting('lock_timeout') AS v`)).rows[0].v, '0', 'lock_timeout restaurado');
  });
}

// Dos migradores simultáneos sobre una base vacía: uno aplica, el otro espera y no repite nada.
async function scenarioConcurrent() {
  const database = `${databases.a}_c`;
  await withClient('nova_market_test', (admin) => admin.query(`CREATE DATABASE ${database}`));
  try {
    const [c1, c2] = [await connect(database), await connect(database)];
    try {
      const [r1, r2] = await Promise.all([migrate(c1, await migrationDir()), migrate(c2, await migrationDir())]);
      const total = [...r1.applied, ...r2.applied].sort();
      assert.equal(total.length, 8, 'cada migración se aplica exactamente una vez');
      assert.equal(new Set(total).size, 8);
      assert.ok(r1.applied.length === 0 || r2.applied.length === 0, 'el segundo migrador no aplica nada');
      assert.equal((await c1.query('SELECT count(*)::int AS n FROM schema_migration')).rows[0].n, 8);
      console.log(`CONCURRENCIA: migrador 1 aplicó ${r1.applied.length}, migrador 2 aplicó ${r2.applied.length}; 8 registros, sin errores`);
    } finally {
      await c1.end();
      await c2.end();
    }
  } finally {
    await withClient('nova_market_test', (admin) => admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`));
  }
}

// ---------------------------------------------------------------------------
// Escenario B: privilegios estilo Supabase y migrador dueño SIN superusuario ni BYPASSRLS.
async function scenarioSupabaseLike() {
  await withClient(databases.b, async (admin) => {
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${apiRoles.join(', ')}`);
    for (const kind of ['TABLES', 'SEQUENCES', 'FUNCTIONS']) {
      await admin.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerRole} IN SCHEMA public GRANT ALL ON ${kind} TO ${apiRoles.join(', ')}`);
    }
  });

  await withClient(databases.b, async (owner) => {
    const base = await migrate(owner, await migrationDir({ upTo: '007' }));
    assert.equal(base.applied.length, 6);
    await owner.query(`INSERT INTO rol(nombre) VALUES ('ADMINISTRADOR')`);
    await owner.query(`INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash,correo)
      SELECT id_rol,'Ana','Prueba','ana_mig','hash-secreto','ana@mig.test' FROM rol`);
    await owner.query(`INSERT INTO cliente(nombre,apellido,dni) VALUES ('Cliente','Mig','12345678')`);
  }, ownerRole, ownerPassword);

  const exposedBefore = await withClient(databases.b, async (admin) => {
    await admin.query('SET ROLE anon');
    const rows = (await admin.query('SELECT usuario, contrasena_hash FROM public.usuario')).rows;
    await admin.query('RESET ROLE');
    return rows;
  });
  assert.equal(exposedBefore.length, 1, 'antes de 008 anon lee usuario (vulnerable)');
  console.log('H1 ANTES (privilegios por defecto de Supabase): anon lee public.usuario incluido contrasena_hash');

  await withClient(databases.b, async (owner) => {
    const result = await migrate(owner, await migrationDir());
    assert.deepEqual(result.applied, ['008_api_privileges_hardening.sql', '009_performance_indexes.sql']);
  }, ownerRole, ownerPassword);

  await withClient(databases.b, async (admin) => {
    const leaks = (await admin.query(`SELECT r.rolname, c.relname, p.priv
      FROM unnest($1::text[]) AS r(rolname)
      CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p(priv)
      WHERE n.nspname='public' AND c.relkind='r' AND c.relname = ANY($2) AND has_table_privilege(r.rolname, c.oid, p.priv)`,
    [apiRoles, NOVA_TABLES])).rows;
    assert.deepEqual(leaks, [], 'ningún privilegio de tabla para anon/authenticated/service_role');
    const seqLeaks = (await admin.query(`SELECT r.rolname, c.relname FROM unnest($1::text[]) AS r(rolname)
      CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='S' AND (has_sequence_privilege(r.rolname, c.oid, 'USAGE') OR has_sequence_privilege(r.rolname, c.oid, 'SELECT'))`, [apiRoles])).rows;
    assert.deepEqual(seqLeaks, []);
    for (const role of apiRoles) {
      assert.equal((await admin.query(`SELECT has_function_privilege($1, 'public.nova_actualizar_alerta_stock()', 'EXECUTE') AS ok`, [role])).rows[0].ok, false);
      await admin.query(`SET ROLE ${role}`);
      await assert.rejects(admin.query('SELECT * FROM public.usuario'), (error) => error.code === '42501');
      await assert.rejects(admin.query(`INSERT INTO public.cliente(nombre,dni) VALUES ('x','87654321')`), (error) => error.code === '42501');
      await admin.query('RESET ROLE');
    }
    // Segunda barrera: una concesión accidental posterior no expone filas por RLS.
    await admin.query('GRANT SELECT ON public.cliente TO authenticated');
    await admin.query('SET ROLE authenticated');
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM public.cliente')).rows[0].n, 0);
    await admin.query('RESET ROLE');
    await admin.query('REVOKE SELECT ON public.cliente FROM authenticated');
    console.log('H1 DESPUÉS: 0 privilegios de tabla/secuencia/función para anon, authenticated y service_role; 42501 al leer/escribir; RLS oculta filas ante una concesión accidental');
  });

  await withClient(databases.b, async (owner) => {
    // Objetos futuros: sin concesión automática a la Data API.
    await owner.query('CREATE TABLE public.tabla_futura(x int)');
    const futureGrants = (await owner.query(`SELECT count(*)::int AS n FROM unnest($1::text[]) r WHERE has_table_privilege(r, 'public.tabla_futura', 'SELECT')`, [apiRoles])).rows[0].n;
    assert.equal(futureGrants, 0);
    await owner.query('DROP TABLE public.tabla_futura');

    // Acceso legítimo del backend (dueño, sin superusuario ni BYPASSRLS) con los servicios reales.
    const me = (await owner.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.deepEqual(me, { rolsuper: false, rolbypassrls: false });
    for (const table of NOVA_TABLES) await owner.query(`SELECT count(*) FROM public.${table}`);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM usuario')).rows[0].n, 1, 'el dueño ve sus filas con RLS activo');
  }, ownerRole, ownerPassword);

  // Los servicios actuales usan id_lote_demo (010/011), la fidelidad (012) y la dirección y el saldo
  // de los movimientos, las devoluciones y el SKU automático (013): requieren todas las migraciones.
  await withClient(databases.b, async (owner) => {
    const result = await migrate(owner, await migrationDir({ upTo: '013' }));
    assert.deepEqual(result.applied, ['010_demo_data_batches.sql', '011_customer_loyalty_index.sql', '012_customer_loyalty_milestones.sql', '013_traceability_refunds_sku.sql']);
  }, ownerRole, ownerPassword);

  const ownerPool = new pg.Pool({ connectionString: urlFor(databases.b, ownerRole, ownerPassword), max: 2 });
  const database = await import('../../src/config/database.js');
  database.setPool(ownerPool);
  try {
    const { createMovement, listMovements } = await import('../../src/services/inventory.service.js');
    const { dashboardSummary, report } = await import('../../src/services/admin.service.js');
    const userId = (await ownerPool.query('SELECT id_usuario FROM usuario LIMIT 1')).rows[0].id_usuario;
    const product = await seedInventory(ownerPool, 'BK');
    await ownerPool.query('INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES ($1,10,5)', [product]);
    const movement = await createMovement({ productId: product, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 7, reason: 'Prueba H1' }, { userId, ip: '127.0.0.1' });
    assert.equal(movement.resultingStock, 3);
    assert.equal(movement.direction, 'SALIDA');
    assert.deepEqual((await ownerPool.query('SELECT direccion, cantidad, stock_resultante FROM movimiento_inventario WHERE id_producto=$1', [product])).rows,
      [{ direccion: 'SALIDA', cantidad: 7, stock_resultante: 3 }], '013: el AJUSTE guarda dirección y saldo');
    assert.equal((await ownerPool.query(`SELECT count(*)::int AS n FROM alerta_stock WHERE id_producto=$1 AND tipo_alerta='STOCK_MINIMO'`, [product])).rows[0].n, 1, 'trigger activo con RLS');
    assert.equal((await listMovements({ productId: product })).length, 1);
    assert.equal(typeof (await dashboardSummary()).transactions, 'number');
    assert.ok(Array.isArray((await report('ventas', {}, userId)).rows));
    assert.ok((await ownerPool.query(`SELECT count(*)::int AS n FROM auditoria WHERE accion='MOVIMIENTO_INVENTARIO'`)).rows[0].n >= 1);
    console.log('BACKEND LEGÍTIMO (dueño sin BYPASSRLS): movimiento + trigger de alerta + auditoría + listado + panel + reporte OK');
  } finally {
    database.setPool(undefined);
    await ownerPool.end();
  }

  // Guardia de 008: un rol que no es dueño ni tiene BYPASSRLS no puede aplicarla.
  const sql008 = await fs.readFile(path.join(migrationsDir, '008_api_privileges_hardening.sql'), 'utf8');
  await withClient(databases.b, async (other) => {
    await assert.rejects(other.query(sql008), (error) => /no es dueño ni tiene BYPASSRLS/.test(error.message));
  }, otherRole, ownerPassword);
  console.log('GUARDIA 008: rol no dueño sin BYPASSRLS -> migración abortada antes de cambiar nada');
}

// ---------------------------------------------------------------------------
// Rendimiento: planes antes y después de 009 con volumen sintético.
async function scenarioPlans() {
  await withClient(databases.p, async (client) => {
    await migrate(client, await migrationDir({ upTo: '008' }));
    await client.query(`INSERT INTO rol(nombre) VALUES ('PERF');
      INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash) SELECT id_rol,'P','P','perf','x' FROM rol;
      INSERT INTO categoria(nombre) VALUES ('perf');
      INSERT INTO producto(id_categoria,codigo_barra,nombre,precio_venta,stock_minimo)
        SELECT 1, 'PERF-'||g, 'Producto '||g, 5, 1 FROM generate_series(1,200) g;
      INSERT INTO caja(codigo) SELECT 'PC-'||g FROM generate_series(1,5) g;
      INSERT INTO venta(id_usuario,id_caja,fecha_hora,total,estado)
        SELECT 1, 1 + (g % 5), TIMESTAMP '2025-01-01' + (g * INTERVAL '5 minutes'), 10,
          CASE WHEN g % 20 = 0 THEN 'EN_PROCESO' WHEN g % 7 = 0 THEN 'ANULADA' ELSE 'PAGADA' END
        FROM generate_series(1,200000) g;
      INSERT INTO pago(id_venta,monto,metodo_pago) SELECT id_venta, 10, 'EFECTIVO' FROM venta WHERE estado='PAGADA';
      INSERT INTO comprobante(id_venta,tipo,serie,numero,monto_total)
        SELECT id_venta,'BOLETA','B001',lpad(id_venta::text,8,'0'),10 FROM venta WHERE estado='PAGADA' AND id_venta % 2 = 0;
      INSERT INTO movimiento_inventario(id_producto,tipo_movimiento,cantidad,fecha)
        SELECT 1 + (g % 200), 'INGRESO', 1, TIMESTAMP '2025-01-01' + (g * INTERVAL '5 minutes') FROM generate_series(1,200000) g;
      ANALYZE;`);

    const queries = {
      'pago por venta': [`SELECT id_pago,metodo_pago,monto FROM pago WHERE id_venta=$1 ORDER BY id_pago`, [150001]],
      'comprobante por venta': [`SELECT * FROM comprobante WHERE id_venta=$1 ORDER BY id_comprobante LIMIT 1`, [150002]],
      'reporte ventas (1 mes Lima)': [`SELECT (v.fecha_hora - INTERVAL '300 minutes')::date AS d, count(*), sum(v.total) FROM venta v
        WHERE v.estado='PAGADA' AND v.fecha_hora >= $1::timestamp AND v.fecha_hora < $2::timestamp GROUP BY 1`, ['2026-06-01 05:00:00', '2026-07-01 05:00:00']],
      'panel (hoy)': [`SELECT count(*)::int, COALESCE(sum(total),0) FROM venta WHERE estado='PAGADA' AND fecha_hora >= $1::timestamp AND fecha_hora < $2::timestamp`,
        ['2026-06-15 05:00:00', '2026-06-16 05:00:00']],
      'movimientos recientes': [`SELECT m.id_movimiento FROM movimiento_inventario m WHERE m.fecha >= $1::timestamp ORDER BY m.fecha DESC LIMIT 200`, ['2026-01-01 05:00:00']],
      'cuadre de turno': [`SELECT p.metodo_pago, sum(p.monto) FROM pago p JOIN venta v ON v.id_venta=p.id_venta
        WHERE v.id_caja=$1 AND v.id_usuario=$2 AND v.fecha_hora >= $3 AND v.fecha_hora <= $4 AND p.estado='APROBADO' GROUP BY 1`, [2, 1, '2026-06-15 05:00:00', '2026-06-16 05:00:00']],
    };
    async function plans() {
      const out = {};
      for (const [name, [sql, params]] of Object.entries(queries)) {
        const plan = (await client.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, params)).rows[0]['QUERY PLAN'][0];
        const nodes = [];
        (function walk(node) { nodes.push(node['Index Name'] ? `${node['Node Type']}(${node['Index Name']})` : node['Node Type']); (node.Plans || []).forEach(walk); })(plan.Plan);
        out[name] = { ms: Number(plan['Execution Time'].toFixed(2)), nodes: [...new Set(nodes)].filter((n) => /Scan/.test(n)).join(' + ') };
      }
      return out;
    }
    const before = await plans();
    const result = await migrate(client, await migrationDir());
    assert.deepEqual(result.applied, ['009_performance_indexes.sql']);
    await client.query('ANALYZE');
    const after = await plans();
    console.log('PLANES (200 000 ventas, 171 429 pagos, ~85 700 comprobantes, 200 000 movimientos):');
    for (const name of Object.keys(queries)) {
      console.log(`  ${name}: antes ${before[name].ms} ms [${before[name].nodes}] -> después ${after[name].ms} ms [${after[name].nodes}]`);
    }
    assert.match(after['pago por venta'].nodes, /idx_pago_venta/);
    assert.match(after['comprobante por venta'].nodes, /idx_comprobante_venta/);
    assert.match(after['panel (hoy)'].nodes, /idx_venta_estado_fecha/);
    assert.match(after['movimientos recientes'].nodes, /idx_mov_fecha/);
    assert.match(after['cuadre de turno'].nodes, /idx_pago_venta/);
    const sizes = (await client.query(`SELECT indexrelid::regclass::text AS name, pg_size_pretty(pg_relation_size(indexrelid)) AS size
      FROM pg_index WHERE indexrelid::regclass::text IN ('idx_pago_venta','idx_comprobante_venta','idx_venta_estado_fecha','idx_mov_fecha') ORDER BY 1`)).rows;
    console.log('  tamaño de índices:', sizes.map((r) => `${r.name}=${r.size}`).join(', '));
  });
}

const admin = await connect('nova_market_test');
try {
  for (const role of apiRoles) {
    if (!(await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount) createdApiRoles.push(role);
  }
  await admin.query(`CREATE ROLE ${ownerRole} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${ownerPassword}'`);
  await admin.query(`CREATE ROLE ${otherRole} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${ownerPassword}'`);
  await admin.query(`CREATE DATABASE ${databases.a}`);
  await admin.query(`CREATE DATABASE ${databases.p}`);

  await scenarioDocker();
  await scenarioConcurrent();

  for (const role of createdApiRoles) await admin.query(`CREATE ROLE ${role} NOLOGIN`);
  await admin.query(`CREATE DATABASE ${databases.b} OWNER ${ownerRole}`);
  await scenarioSupabaseLike();
  await scenarioPlans();
  console.log('PASS: migrator, 008 and 009 validated on isolated PostgreSQL 16.');
} finally {
  for (const name of Object.values(databases)) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch((e) => console.error(e.message));
  for (const role of [ownerRole, otherRole, ...createdApiRoles]) await admin.query(`DROP ROLE IF EXISTS ${role}`).catch((e) => console.error(e.message));
  const leftovers = (await admin.query(`SELECT
    (SELECT count(*)::int FROM pg_database WHERE datname LIKE 'nova_mig_%') AS databases,
    (SELECT count(*)::int FROM pg_roles WHERE rolname LIKE 'nova_mig_%' OR rolname = ANY($1)) AS roles`, [createdApiRoles])).rows[0];
  console.log('CLEANUP:', JSON.stringify(leftovers));
  await admin.end();
  for (const dir of tempDirs) await fs.rm(dir, { recursive: true, force: true });
}
