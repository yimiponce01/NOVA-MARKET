import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Valida las migraciones 010 (lotes DEMO) y 011 (índice de fidelización) en
// PostgreSQL 16 aislado. Crea bases y roles desechables en el contenedor de
// pruebas (127.0.0.1:55432) y los elimina al terminar.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');
const connection = new URL(databaseUrl);
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');
assert.equal(decodeURIComponent(connection.username), 'nova_market_test_user', 'Refusing to use a non-test database user.');

process.env.DOTENV_CONFIG_PATH = path.join(process.cwd(), '.env.validate-analytics-missing');
const { runMigrations } = await import('../../scripts/migration-runner.js');

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const migrationsDir = path.join(backendRoot, 'database', 'migrations');
const suffix = `${process.pid}`;
const databases = { a: `nova_ana_a_${suffix}`, b: `nova_ana_b_${suffix}`, c: `nova_ana_c_${suffix}`, p: `nova_ana_p_${suffix}` };
const ownerRole = `nova_ana_owner_${suffix}`;
const otherRole = `nova_ana_other_${suffix}`;
const password = crypto.randomBytes(18).toString('hex');
const apiRoles = ['anon', 'authenticated', 'service_role'];
const createdApiRoles = [];
const tempDirs = [];
const silent = { log() {}, error() {} };
const MARKED = ['usuario', 'cliente', 'categoria', 'producto', 'proveedor', 'orden_compra', 'lote', 'caja', 'cierre_caja', 'venta', 'movimiento_inventario'];
// Este validador cubre 010/011 sobre el directorio hasta 011; 012 se valida en validate-loyalty-milestones.mjs.
const NEW_MIGRATIONS = ['010_demo_data_batches.sql', '011_customer_loyalty_index.sql'];

const urlFor = (database, user = null, secret = null) => {
  const url = new URL(databaseUrl);
  url.pathname = `/${database}`;
  if (user) { url.username = user; url.password = secret; }
  return url.toString();
};
async function connect(database, user, secret) {
  const client = new pg.Client({ connectionString: urlFor(database, user, secret) });
  await client.connect();
  return client;
}
async function withClient(database, work, user, secret) {
  const client = await connect(database, user, secret);
  try { return await work(client); } finally { await client.end(); }
}
async function migrationDir(upTo) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-ana-'));
  tempDirs.push(dir);
  const manifest = JSON.parse(await fs.readFile(path.join(migrationsDir, 'checksums.json'), 'utf8'));
  const subset = {};
  for (const name of Object.keys(manifest).filter((file) => file.slice(0, 3) <= upTo)) {
    await fs.copyFile(path.join(migrationsDir, name), path.join(dir, name));
    subset[name] = manifest[name];
  }
  await fs.writeFile(path.join(dir, 'checksums.json'), JSON.stringify(subset, null, 2));
  return dir;
}
const migrate = (client, directory, options = {}) => runMigrations({ client, directory, logger: silent, ...options });

/** Datos comerciales representativos (incluye filas con el marcador DEMO-SEED heredado). */
async function seedBusiness(client) {
  await client.query(`
    INSERT INTO rol(nombre) VALUES ('ADMINISTRADOR'), ('CAJERO');
    INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash) VALUES (2,'Caja','Real','cajero_real','x'), (2,'Demo','Cajero','demo_cajero','x');
    INSERT INTO cliente(nombre,apellido,dni) VALUES ('Cliente','Real','11112222'), ('Keiko Sofía','Fujimori Higuchi','76453210');
    INSERT INTO categoria(nombre) VALUES ('Abarrotes'), ('DEMO | Muestras');
    INSERT INTO producto(id_categoria,codigo_barra,nombre,precio_venta,stock_minimo) VALUES (1,'7750000000123','Arroz',24.90,5), (2,'DEMO-AGUA-01','DEMO | Agua',2.50,4);
    INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES (1,50,5), (2,12,4);
    INSERT INTO caja(codigo) VALUES ('CAJA-01');
    INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial,observacion) VALUES (1,2,100,'DEMO-SEED:OPEN-SHIFT');
    INSERT INTO venta(id_usuario,id_caja,id_cliente,total,estado,fecha_hora) VALUES (1,1,1,24.90,'PAGADA','2026-03-01 15:00'), (2,1,2,2.50,'PAGADA','2026-11-26 04:25');
    INSERT INTO detalle_venta(id_venta,id_producto,cantidad,precio_unitario,subtotal) VALUES (1,1,1,24.90,24.90), (2,2,1,2.50,2.50);
    INSERT INTO pago(id_venta,monto,metodo_pago) VALUES (1,24.90,'EFECTIVO'), (2,2.50,'YAPE');
    INSERT INTO movimiento_inventario(id_producto,tipo_movimiento,cantidad,referencia) VALUES (1,'SALIDA_VENTA',1,'VENTA-1'), (2,'SALIDA_VENTA',1,'DEMO-SEED:SALE-001');
  `);
}
/** Huella de todos los datos de las tablas marcadas, ignorando la columna nueva. */
async function fingerprint(client) {
  const out = {};
  for (const table of [...MARKED, 'detalle_venta', 'pago', 'inventario']) {
    const columns = (await client.query(`SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) AS cols
      FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name <> 'id_lote_demo'`, [table])).rows[0].cols;
    out[table] = (await client.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h
      FROM (SELECT ${columns} FROM public.${table}) t`)).rows[0];
  }
  return out;
}

// ---------------------------------------------------------------------------
// A: PostgreSQL estándar (Docker), migrador superusuario, base con datos 001-009.
async function scenarioDocker() {
  await withClient(databases.a, async (client) => {
    await migrate(client, await migrationDir('009'));
    await seedBusiness(client);
    const before = await fingerprint(client);

    const check = await migrate(client, await migrationDir('011'), { mode: 'check' });
    assert.deepEqual(check.pending, NEW_MIGRATIONS, '--check informa 010 y 011 pendientes sin aplicarlas');
    assert.equal((await client.query(`SELECT to_regclass('public.lote_datos_demo') AS r`)).rows[0].r, null, '--check no crea nada');

    const result = await migrate(client, await migrationDir('011'));
    assert.deepEqual(result.applied, NEW_MIGRATIONS);
    assert.deepEqual(result.skipped, ['003_supabase_auth.sql']);
    assert.deepEqual(await fingerprint(client), before, 'los datos existentes no cambian');
    for (const table of MARKED) {
      const marked = (await client.query(`SELECT count(*)::int AS n FROM public.${table} WHERE id_lote_demo IS NOT NULL`)).rows[0].n;
      assert.equal(marked, 0, `${table}: 010 no clasifica filas`);
    }
    console.log('DATOS: 010/011 aplicadas; huella md5 de 14 tablas idéntica; 0 filas clasificadas (todo sigue siendo real)');

    const columns = (await client.query(`SELECT c.table_name, c.is_nullable, ccu.table_name AS ref, rc.delete_rule
      FROM information_schema.columns c
      JOIN information_schema.key_column_usage k ON k.table_schema=c.table_schema AND k.table_name=c.table_name AND k.column_name=c.column_name
      JOIN information_schema.referential_constraints rc ON rc.constraint_name=k.constraint_name AND rc.constraint_schema=k.constraint_schema
      JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name=rc.unique_constraint_name AND ccu.constraint_schema=rc.unique_constraint_schema
      WHERE c.table_schema='public' AND c.column_name='id_lote_demo' ORDER BY 1`)).rows;
    assert.deepEqual(columns.map((r) => r.table_name), [...MARKED].sort());
    assert.ok(columns.every((r) => r.is_nullable === 'YES' && r.ref === 'lote_datos_demo' && r.delete_rule === 'RESTRICT'));
    const partial = (await client.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public'
      AND indexname LIKE 'idx_%_lote_demo' AND indexdef LIKE '%WHERE (id_lote_demo IS NOT NULL)%'`)).rows[0].n;
    assert.equal(partial, MARKED.length);
    const loyalty = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname='idx_venta_cliente_pagada'`)).rows[0].indexdef;
    assert.match(loyalty, /\(id_cliente, fecha_hora\) WHERE \(\(\(estado\)::text = 'PAGADA'::text\) AND \(id_cliente IS NOT NULL\)\)/);
    console.log(`ESTRUCTURA: id_lote_demo NULL-able con FK RESTRICT en ${columns.length} tablas; ${partial} índices parciales; idx_venta_cliente_pagada parcial`);

    // Integridad de lotes: etiqueta única, tipo válido, no se borra un lote con filas.
    const lot = (await client.query(`INSERT INTO lote_datos_demo(etiqueta,tipo,descripcion) VALUES ('PRUEBA-1','GENERADO','prueba') RETURNING id_lote_demo`)).rows[0].id_lote_demo;
    await assert.rejects(client.query(`INSERT INTO lote_datos_demo(etiqueta,tipo,descripcion) VALUES ('PRUEBA-1','GENERADO','x')`), { code: '23505' });
    await assert.rejects(client.query(`INSERT INTO lote_datos_demo(etiqueta,tipo,descripcion) VALUES ('PRUEBA-2','OTRO','x')`), { code: '23514' });
    await client.query('BEGIN');
    await client.query('UPDATE cliente SET id_lote_demo=$1 WHERE dni=$2', [lot, '76453210']);
    await assert.rejects(client.query('DELETE FROM lote_datos_demo WHERE id_lote_demo=$1', [lot]), { code: '23503' });
    await client.query('ROLLBACK');
    await assert.rejects(client.query('UPDATE venta SET id_lote_demo=999 WHERE id_venta=1'), { code: '23503' });
    await client.query('DELETE FROM lote_datos_demo WHERE id_lote_demo=$1', [lot]);
    console.log('INTEGRIDAD: etiqueta única, tipo validado, lote con filas no se puede borrar (23503), FK a lote inexistente rechazada');

    // Seguridad sin roles de Supabase.
    const security = (await client.query(`SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
      has_table_privilege('public', c.oid, 'SELECT') AS public_select FROM pg_class c WHERE c.oid='public.lote_datos_demo'::regclass`)).rows[0];
    assert.deepEqual(security, { rls: true, force: false, public_select: false });

    const rerun = await migrate(client, await migrationDir('011'));
    assert.deepEqual(rerun.applied, []);
    for (const name of NEW_MIGRATIONS) {
      await client.query(await fs.readFile(path.join(migrationsDir, name), 'utf8'));
    }
    assert.equal((await client.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND (indexname LIKE 'idx_%_lote_demo' OR indexname='idx_venta_cliente_pagada')`)).rows[0].n, MARKED.length + 1);
    console.log('REEJECUCIÓN: migrador 0 aplicadas; reaplicar los SQL directamente no duplica columnas ni índices');
  });
}

// Dos migradores simultáneos desde 009: 010 y 011 se aplican exactamente una vez.
async function scenarioConcurrent() {
  await withClient(databases.c, async (client) => migrate(client, await migrationDir('009')));
  const [c1, c2] = [await connect(databases.c), await connect(databases.c)];
  try {
    const [r1, r2] = await Promise.all([migrate(c1, await migrationDir('011')), migrate(c2, await migrationDir('011'))]);
    assert.deepEqual([...r1.applied, ...r2.applied].sort(), NEW_MIGRATIONS);
    const rows = (await c1.query(`SELECT nombre FROM schema_migration WHERE nombre LIKE '01%' ORDER BY 1`)).rows.map((r) => r.nombre);
    assert.deepEqual(rows, NEW_MIGRATIONS);
    console.log(`CONCURRENCIA: migrador 1 aplicó ${r1.applied.length}, migrador 2 aplicó ${r2.applied.length}; sin duplicados`);
  } finally {
    await c1.end();
    await c2.end();
  }
}

// B: privilegios por defecto estilo Supabase y migrador dueño SIN superusuario ni BYPASSRLS.
async function scenarioSupabaseLike() {
  await withClient(databases.b, async (owner) => {
    await migrate(owner, await migrationDir('009'));
    await seedBusiness(owner);
  }, ownerRole, password);
  // Simula que Supabase vuelve a conceder por defecto todo a la Data API después de 008.
  await withClient(databases.b, async (admin) => {
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${apiRoles.join(', ')}`);
    for (const kind of ['TABLES', 'SEQUENCES']) {
      await admin.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerRole} IN SCHEMA public GRANT ALL ON ${kind} TO ${apiRoles.join(', ')}`);
    }
  });
  await withClient(databases.b, async (owner) => {
    const result = await migrate(owner, await migrationDir('011'));
    assert.deepEqual(result.applied, NEW_MIGRATIONS);
    await owner.query(`INSERT INTO lote_datos_demo(etiqueta,tipo,descripcion) VALUES ('OWNER-OK','GENERADO','el dueño escribe')`);
    await owner.query(`UPDATE venta SET id_lote_demo=(SELECT id_lote_demo FROM lote_datos_demo WHERE etiqueta='OWNER-OK') WHERE id_venta=2`);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM venta WHERE id_lote_demo IS NOT NULL')).rows[0].n, 1);
    assert.equal((await owner.query(`SELECT count(*)::int AS n FROM venta WHERE estado='PAGADA' AND id_cliente IS NOT NULL`)).rows[0].n, 2);
  }, ownerRole, password);

  await withClient(databases.b, async (admin) => {
    const leaks = (await admin.query(`SELECT r.rolname, p.priv FROM unnest($1::text[]) AS r(rolname)
      CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p(priv)
      WHERE has_table_privilege(r.rolname, 'public.lote_datos_demo', p.priv)`, [apiRoles])).rows;
    assert.deepEqual(leaks, [], 'la Data API no tiene privilegios sobre lote_datos_demo pese a los privilegios por defecto');
    const seqLeaks = (await admin.query(`SELECT r.rolname FROM unnest($1::text[]) AS r(rolname)
      WHERE has_sequence_privilege(r.rolname, 'public.lote_datos_demo_id_lote_demo_seq', 'USAGE')`, [apiRoles])).rows;
    assert.deepEqual(seqLeaks, []);
    for (const role of apiRoles) {
      await admin.query(`SET ROLE ${role}`);
      await assert.rejects(admin.query('SELECT * FROM public.lote_datos_demo'), { code: '42501' });
      await assert.rejects(admin.query('SELECT id_lote_demo FROM public.venta'), { code: '42501' });
      await admin.query('RESET ROLE');
    }
    // Segunda barrera: aunque alguien conceda SELECT por error, RLS no muestra filas.
    await admin.query('GRANT SELECT ON public.lote_datos_demo TO anon');
    await admin.query('SET ROLE anon');
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM public.lote_datos_demo')).rows[0].n, 0);
    await admin.query('RESET ROLE');
    await admin.query('REVOKE SELECT ON public.lote_datos_demo FROM anon');
  });
  console.log('SEGURIDAD (estilo Supabase): dueño sin BYPASSRLS opera; anon/authenticated/service_role -> 42501; concesión accidental -> RLS 0 filas');

  // Un rol que no es dueño no puede aplicar 010 y no deja cambios a medias.
  await withClient(databases.b, async (admin) => {
    await admin.query(`DELETE FROM schema_migration WHERE nombre IN ('010_demo_data_batches.sql', '011_customer_loyalty_index.sql')`);
  });
  const sql010 = await fs.readFile(path.join(migrationsDir, '010_demo_data_batches.sql'), 'utf8');
  await withClient(databases.b, async (other) => {
    await other.query('BEGIN');
    await assert.rejects(other.query(sql010), (error) => /no es dueño ni tiene BYPASSRLS|must be owner|permission denied/.test(error.message));
    await other.query('ROLLBACK');
  }, otherRole, password);
  console.log('GUARDIA 010: rol no dueño sin BYPASSRLS -> abortada en transacción, sin cambios');
}

// Rendimiento: contador anual de fidelización antes y después de 011.
async function scenarioPlans() {
  await withClient(databases.p, async (client) => {
    await migrate(client, await migrationDir('010'));
    await client.query(`INSERT INTO rol(nombre) VALUES ('PERF');
      INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash) SELECT id_rol,'P','P','perf','x' FROM rol;
      INSERT INTO caja(codigo) VALUES ('PC-1');
      INSERT INTO cliente(nombre,dni) SELECT 'Cliente '||g, lpad(g::text,8,'0') FROM generate_series(1,500) g;
      INSERT INTO venta(id_usuario,id_caja,id_cliente,fecha_hora,total,estado)
        SELECT 1, 1, CASE WHEN g % 10 = 0 THEN 1 + (g % 500) END, TIMESTAMP '2025-01-01' + (g * INTERVAL '3 minutes'), 10,
          CASE WHEN g % 13 = 0 THEN 'ANULADA' ELSE 'PAGADA' END
        FROM generate_series(1,300000) g;
      ANALYZE;`);
    const sql = `SELECT count(*)::int AS n FROM venta WHERE id_cliente=$1 AND estado='PAGADA' AND fecha_hora >= $2::timestamp AND fecha_hora < $3::timestamp`;
    const params = [141, '2026-01-01 05:00:00', '2027-01-01 05:00:00'];
    const plan = async () => {
      const result = (await client.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, params)).rows[0]['QUERY PLAN'][0];
      const nodes = [];
      (function walk(node) { nodes.push(node['Index Name'] ? `${node['Node Type']}(${node['Index Name']})` : node['Node Type']); (node.Plans || []).forEach(walk); })(result.Plan);
      return { ms: Number(result['Execution Time'].toFixed(2)), nodes: nodes.filter((n) => /Scan/.test(n)).join(' + ') };
    };
    const count = (await client.query(sql, params)).rows[0].n;
    const before = await plan();
    const result = await migrate(client, await migrationDir('011'));
    assert.deepEqual(result.applied, ['011_customer_loyalty_index.sql']);
    await client.query('ANALYZE');
    const after = await plan();
    assert.ok(count > 0, 'el cliente de prueba tiene compras en el año');
    assert.equal((await client.query(sql, params)).rows[0].n, count, 'el índice no cambia el resultado');
    assert.match(after.nodes, /idx_venta_cliente_pagada/);
    const size = (await client.query(`SELECT pg_size_pretty(pg_relation_size('idx_venta_cliente_pagada')) AS s,
      pg_size_pretty(pg_relation_size('venta')) AS t`)).rows[0];
    const withClientCount = (await client.query("SELECT count(*)::int AS n FROM venta WHERE estado='PAGADA' AND id_cliente IS NOT NULL")).rows[0].n;
    console.log(`PLAN fidelización (300 000 ventas, ${withClientCount} pagadas con cliente): antes ${before.ms} ms [${before.nodes}] -> después ${after.ms} ms [${after.nodes}]; índice ${size.s} (tabla ${size.t}); resultado ${count} idéntico`);
  });
}

const admin = await connect('nova_market_test');
try {
  for (const role of apiRoles) {
    if (!(await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount) createdApiRoles.push(role);
  }
  await admin.query(`CREATE ROLE ${ownerRole} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${password}'`);
  await admin.query(`CREATE ROLE ${otherRole} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
  for (const role of createdApiRoles) await admin.query(`CREATE ROLE ${role} NOLOGIN`);
  await admin.query(`CREATE DATABASE ${databases.a}`);
  await admin.query(`CREATE DATABASE ${databases.c}`);
  await admin.query(`CREATE DATABASE ${databases.p}`);
  await admin.query(`CREATE DATABASE ${databases.b} OWNER ${ownerRole}`);

  await scenarioDocker();
  await scenarioConcurrent();
  await scenarioSupabaseLike();
  await scenarioPlans();
  console.log('PASS: migrations 010 and 011 validated on isolated PostgreSQL 16.');
} finally {
  for (const database of Object.values(databases)) await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await admin.query(`DROP OWNED BY ${ownerRole}, ${otherRole}`).catch(() => {});
  await admin.query(`DROP ROLE IF EXISTS ${ownerRole}`);
  await admin.query(`DROP ROLE IF EXISTS ${otherRole}`);
  for (const role of createdApiRoles) {
    await admin.query(`DROP OWNED BY ${role}`).catch(() => {});
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
  }
  await admin.end();
  for (const dir of tempDirs) await fs.rm(dir, { recursive: true, force: true });
}
