import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Valida la migración 012 (reconocimientos de fidelidad) y el servicio de hitos
// en PostgreSQL 16 aislado (127.0.0.1:55432). Crea bases y roles desechables y
// los elimina al terminar. No toca nova_market ni ninguna base comercial.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');
const connection = new URL(databaseUrl);
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');
assert.equal(decodeURIComponent(connection.username), 'nova_market_test_user', 'Refusing to use a non-test database user.');

process.env.DOTENV_CONFIG_PATH = path.join(process.cwd(), '.env.validate-loyalty-missing');
const { runMigrations } = await import('../../scripts/migration-runner.js');
const { setPool, closePool } = await import('../../src/config/database.js');
const { BirthdayService, localDateInLima } = await import('../../src/services/birthday.service.js');

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const migrationsDir = path.join(backendRoot, 'database', 'migrations');
const suffix = `${process.pid}`;
const databases = { a: `nova_loy_a_${suffix}`, b: `nova_loy_b_${suffix}` };
const ownerRole = `nova_loy_owner_${suffix}`;
const otherRole = `nova_loy_other_${suffix}`;
const password = crypto.randomBytes(18).toString('hex');
const apiRoles = ['anon', 'authenticated', 'service_role'];
const createdApiRoles = [];
const tempDirs = [];
const silent = { log() {}, error() {} };
const MIGRATION = '012_customer_loyalty_milestones.sql';

const urlFor = (database, user = null, secret = null) => {
  const url = new URL(databaseUrl);
  url.pathname = `/${database}`;
  if (user) { url.username = user; url.password = secret; }
  return url.toString();
};
async function withClient(database, work, user, secret) {
  const client = new pg.Client({ connectionString: urlFor(database, user, secret) });
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}
async function migrationDir(upTo) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-loy-'));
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

const TODAY = localDateInLima(new Date());
const BIRTHDAY_TODAY = `1990-${TODAY.slice(5)}`;
const NOT_BIRTHDAY = TODAY.slice(5) === '02-17' ? '1991-02-18' : '1991-02-17';

/** Clientes con 636 (Christian, sin cumpleaños), 636 (cumpleaños hoy), 1350, 499 y 999 compras pagadas. */
async function seedCustomers(client) {
  await client.query(`
    INSERT INTO rol(nombre) VALUES ('ADMINISTRADOR'), ('CAJERO');
    INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash) VALUES (2,'Caja','Prueba','cajero_loy','x');
    INSERT INTO caja(codigo) VALUES ('CAJA-01');
  `);
  const customers = [
    ['Christian Demo', 'Alvarado', '79898999', NOT_BIRTHDAY, 636],
    ['Cumple', 'Fiel', '70000636', BIRTHDAY_TODAY, 636],
    ['Mil', 'Trescientos', '70001350', NOT_BIRTHDAY, 1350],
    ['Casi', 'Quinientos', '70000499', NOT_BIRTHDAY, 499],
    ['Casi', 'Mil', '70000999', NOT_BIRTHDAY, 999],
  ];
  const ids = {};
  for (const [nombre, apellido, dni, birth, paid] of customers) {
    const id = (await client.query(`INSERT INTO cliente(nombre,apellido,dni,fecha_nacimiento) VALUES ($1,$2,$3,$4::date) RETURNING id_cliente`,
      [nombre, apellido, dni, birth])).rows[0].id_cliente;
    ids[dni] = id;
    await client.query(`INSERT INTO venta(id_usuario,id_caja,id_cliente,total,estado,fecha_hora)
      SELECT 1, 1, $1, 10 + (g % 50), 'PAGADA', TIMESTAMP '2025-01-01 15:00' + g * INTERVAL '13 hours'
      FROM generate_series(1, $2::int) AS g`, [id, paid]);
  }
  // Ventas no pagadas no cuentan para la fidelidad.
  await client.query(`INSERT INTO venta(id_usuario,id_caja,id_cliente,total,estado) VALUES (1,1,$1,5,'ANULADA'), (1,1,$1,5,'EN_PROCESO')`, [ids['70000499']]);
  return ids;
}
async function fingerprint(client) {
  const out = {};
  for (const table of ['cliente', 'venta', 'felicitacion_cumpleanos']) {
    out[table] = (await client.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${table} t`)).rows[0];
  }
  return out;
}

// ---------------------------------------------------------------------------
// A: PostgreSQL estándar (Docker): migración, estructura, datos intactos y servicio real.
async function scenarioDocker() {
  let ids;
  await withClient(databases.a, async (client) => {
    await migrate(client, await migrationDir('011'));
    ids = await seedCustomers(client);
    const before = await fingerprint(client);

    // Este validador comprueba 012 aislada: el directorio llega hasta 012; 013 se aplica después, antes de usar los servicios.
    const upTo012 = await migrationDir('012');
    const check = await migrate(client, upTo012, { mode: 'check' });
    assert.deepEqual(check.pending, [MIGRATION], '--check informa solo 012 pendiente');
    assert.equal((await client.query(`SELECT to_regclass('public.reconocimiento_fidelidad') AS r`)).rows[0].r, null, '--check no crea nada');
    const result = await migrate(client, upTo012);
    assert.deepEqual([result.applied, result.skipped], [[MIGRATION], ['003_supabase_auth.sql']]);
    assert.deepEqual(await fingerprint(client), before, 'clientes, ventas y felicitaciones no cambian');
    const rerun = await migrate(client, upTo012);
    assert.deepEqual(rerun.applied, []);
    console.log('MIGRACION: 012 aplicada sola; --check no crea nada; reejecución sin cambios; huella md5 de cliente/venta/felicitaciones idéntica');

    const constraints = (await client.query(`SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid='public.reconocimiento_fidelidad'::regclass ORDER BY conname`)).rows;
    const byName = Object.fromEntries(constraints.map((row) => [row.conname, row]));
    assert.equal(byName.uq_reconocimiento_cliente_hito.def, 'UNIQUE (id_cliente, hito)');
    assert.match(constraints.find((row) => row.contype === 'f').def, /REFERENCES cliente\(id_cliente\) ON DELETE CASCADE/);
    const rls = (await client.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid='public.reconocimiento_fidelidad'::regclass`)).rows[0];
    assert.deepEqual(rls, { relrowsecurity: true, relforcerowsecurity: false });
    const publicGrants = (await client.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants
      WHERE table_name='reconocimiento_fidelidad' AND grantee='PUBLIC'`)).rows[0].n;
    assert.equal(publicGrants, 0);
    const christian = ids['79898999'];
    await assert.rejects(client.query('INSERT INTO reconocimiento_fidelidad(id_cliente,hito,compras_al_reconocer) VALUES ($1,750,800)', [christian]), { code: '23514' });
    await assert.rejects(client.query('INSERT INTO reconocimiento_fidelidad(id_cliente,hito,compras_al_reconocer) VALUES ($1,500,499)', [christian]), { code: '23514' });
    await assert.rejects(client.query('INSERT INTO reconocimiento_fidelidad(id_cliente,hito,compras_al_reconocer) VALUES (999999,500,500)'), { code: '23503' });
    console.log('ESTRUCTURA: UNIQUE (id_cliente, hito); FK a cliente ON DELETE CASCADE; CHECK de hito múltiplo de 500 y compras >= hito; RLS activa sin FORCE; sin privilegios para PUBLIC');

    // Plan: el conteo usa el índice parcial de 011.
    await client.query('ANALYZE venta');
    await client.query('SET enable_seqscan = off');
    const plan = (await client.query(`EXPLAIN SELECT count(*)::int AS purchases FROM public.venta WHERE id_cliente = $1 AND estado = 'PAGADA'`, [christian])).rows.map((row) => row['QUERY PLAN']).join(' ');
    await client.query('RESET enable_seqscan');
    assert.match(plan, /idx_venta_cliente_pagada/);
    console.log('PLAN: el contador histórico usa idx_venta_cliente_pagada');

    // Los servicios actuales requieren también 013 (trazabilidad de movimientos, devoluciones y SKU).
    const rest = await migrate(client, migrationsDir);
    assert.deepEqual(rest.applied, ['013_traceability_refunds_sku.sql']);
    assert.deepEqual(await fingerprint(client), before, '013 no cambia clientes, ventas ni felicitaciones');
  });

  // Servicio real (mismo código que la ruta /api/clientes/identificar) sobre la base A.
  const pool = new pg.Pool({ connectionString: urlFor(databases.a), max: 8 });
  setPool(pool);
  const noScrall = async () => { throw new Error('un cliente local con fecha de nacimiento no consulta Scrall'); };
  const service = new BirthdayService({ logger: { warn(message, data) { throw new Error(`${message} ${JSON.stringify(data)}`); } } });
  const identify = (dni) => service.identify({ dni, lookup: noScrall });
  const recognitions = async (dni) => (await pool.query('SELECT hito, compras_al_reconocer FROM reconocimiento_fidelidad WHERE id_cliente=$1 ORDER BY hito', [ids[dni]])).rows;
  try {
    const results = await Promise.all(Array.from({ length: 8 }, () => identify('79898999')));
    assert.ok(results.every((r) => r.status === 'IDENTIFIED' && r.birthday === false && r.loyalty.purchases === 636 && r.loyalty.milestone.threshold === 500));
    assert.equal(results.filter((r) => r.loyalty.celebrated).length, 1, '8 consultas simultáneas: una sola celebración');
    assert.ok(results.every((r) => r.loyalty.recognized));
    assert.deepEqual(await recognitions('79898999'), [{ hito: 500, compras_al_reconocer: 636 }]);
    const repeat = await identify('79898999');
    assert.deepEqual([repeat.loyalty.celebrated, repeat.loyalty.recognized], [false, true]);
    console.log('CASOS 4 y 7: Christian 636 compras -> hito 500 "Cliente más fiel"; 8 consultas simultáneas -> 1 celebración; repetición -> sin celebración');

    const birthday = await identify('70000636');
    assert.deepEqual([birthday.birthday, birthday.celebrated, birthday.loyalty.purchases, birthday.loyalty.celebrated], [true, true, 636, false]);
    assert.deepEqual(await recognitions('70000636'), [], 'el día del cumpleaños no se registra el hito');
    console.log('CASO 1: cumpleaños hoy con 636 compras -> solo cumpleaños (celebrated=true), fidelidad sin registrar');

    const legend = await identify('70001350');
    assert.deepEqual([legend.loyalty.milestone.threshold, legend.loyalty.milestone.title, legend.loyalty.celebrated], [1000, 'Cliente legendario', true]);
    assert.deepEqual(await recognitions('70001350'), [{ hito: 1000, compras_al_reconocer: 1350 }]);
    console.log('CASO 5: 1350 compras -> hito 1000 "Cliente legendario" (no 500)');

    const normal = await identify('70000499');
    assert.deepEqual([normal.loyalty.purchases, normal.loyalty.milestone, normal.loyalty.celebrated, normal.loyalty.nextMilestone.remaining], [499, null, false, 1]);
    console.log('CASO 3: 499 compras pagadas (más 1 anulada y 1 en proceso) -> sin celebración; faltan 1');

    // Caso 6: la compra pagada número 1000 activa el nuevo hito.
    const first = await identify('70000999');
    assert.deepEqual([first.loyalty.milestone.threshold, first.loyalty.celebrated], [500, true]);
    await pool.query(`INSERT INTO venta(id_usuario,id_caja,id_cliente,total,estado) VALUES (1,1,$1,12,'PAGADA')`, [ids['70000999']]);
    const after = await identify('70000999');
    assert.deepEqual([after.loyalty.purchases, after.loyalty.milestone.threshold, after.loyalty.celebrated], [1000, 1000, true]);
    assert.equal((await identify('70000999')).loyalty.celebrated, false);
    assert.deepEqual((await recognitions('70000999')).map((row) => row.hito), [500, 1000]);
    console.log('CASO 6: 999 -> hito 500; tras la venta pagada 1000 -> nueva celebración "Cliente legendario"; repetición sin celebración');
  } finally {
    await closePool();
  }
}

// B: privilegios por defecto estilo Supabase y migrador dueño SIN superusuario ni BYPASSRLS.
async function scenarioSupabaseLike() {
  await withClient(databases.b, async (owner) => {
    await migrate(owner, await migrationDir('011'));
  }, ownerRole, password);
  await withClient(databases.b, async (admin) => {
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${apiRoles.join(', ')}`);
    for (const kind of ['TABLES', 'SEQUENCES']) {
      await admin.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerRole} IN SCHEMA public GRANT ALL ON ${kind} TO ${apiRoles.join(', ')}`);
    }
  });
  // Un rol que no es dueño no puede aplicar 012 y no deja cambios a medias.
  await withClient(databases.b, async (admin) => {
    await admin.query(`GRANT CREATE, USAGE ON SCHEMA public TO ${otherRole}`);
    await admin.query(`GRANT SELECT, INSERT, UPDATE ON public.schema_migration TO ${otherRole}`);
  });
  await withClient(databases.b, async (other) => {
    await assert.rejects(other.query(`SELECT 1 FROM public.cliente`), { code: '42501' });
  }, otherRole, password);

  await withClient(databases.b, async (owner) => {
    const result = await migrate(owner, await migrationDir('012'));
    assert.deepEqual(result.applied, [MIGRATION]);
    await owner.query(`INSERT INTO cliente(nombre,apellido,dni) VALUES ('Dueño','Escribe','70000001')`);
    await owner.query(`INSERT INTO reconocimiento_fidelidad(id_cliente,hito,compras_al_reconocer) SELECT id_cliente, 500, 500 FROM cliente WHERE dni='70000001'`);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM reconocimiento_fidelidad')).rows[0].n, 1, 'RLS sin FORCE no bloquea al dueño');
  }, ownerRole, password);

  await withClient(databases.b, async (admin) => {
    const leaks = (await admin.query(`SELECT r.rolname, p.priv FROM unnest($1::text[]) AS r(rolname)
      CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p(priv)
      WHERE has_table_privilege(r.rolname, 'public.reconocimiento_fidelidad', p.priv)`, [apiRoles])).rows;
    assert.deepEqual(leaks, [], 'la Data API no tiene privilegios pese a los privilegios por defecto');
    const seqLeaks = (await admin.query(`SELECT r.rolname FROM unnest($1::text[]) AS r(rolname)
      WHERE has_sequence_privilege(r.rolname, 'public.reconocimiento_fidelidad_id_reconocimiento_seq', 'USAGE')`, [apiRoles])).rows;
    assert.deepEqual(seqLeaks, []);
    for (const role of apiRoles) {
      await admin.query(`SET ROLE ${role}`);
      await assert.rejects(admin.query('SELECT * FROM public.reconocimiento_fidelidad'), { code: '42501' });
      await admin.query('RESET ROLE');
    }
    await admin.query('GRANT SELECT ON public.reconocimiento_fidelidad TO anon');
    await admin.query('SET ROLE anon');
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM public.reconocimiento_fidelidad')).rows[0].n, 0, 'concesión accidental: RLS no muestra filas');
    await admin.query('RESET ROLE');
    await admin.query('REVOKE SELECT ON public.reconocimiento_fidelidad FROM anon');
  });
  console.log('SEGURIDAD (estilo Supabase): dueño sin BYPASSRLS escribe; anon/authenticated/service_role -> 42501; concesión accidental -> RLS 0 filas');

  // La 012 aplicada por un rol que no es dueño de la tabla se rechaza (base nueva, tabla creada por el dueño).
  await withClient(databases.b, async (admin) => {
    await admin.query(`DELETE FROM schema_migration WHERE nombre=$1`, [MIGRATION]);
    await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${otherRole}`);
  });
  await withClient(databases.b, async (other) => {
    // El migrador lo rechaza antes de aplicar nada (no puede ni ajustar schema_migration).
    await assert.rejects(migrate(other, await migrationDir('012')), (error) => error.code === '42501' || /no es dueño ni tiene BYPASSRLS/.test(error.message));
    // La guarda propia de 012 también lo rechaza si se ejecuta su SQL directamente.
    const sql012 = await fs.readFile(path.join(migrationsDir, MIGRATION), 'utf8');
    await other.query('BEGIN');
    await assert.rejects(other.query(sql012), (error) => /no es dueño ni tiene BYPASSRLS/.test(error.message));
    await other.query('ROLLBACK');
  }, otherRole, password);
  await withClient(databases.b, async (admin) => {
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM schema_migration WHERE nombre=$1', [MIGRATION])).rows[0].n, 0, 'sin registro a medias');
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM reconocimiento_fidelidad')).rows[0].n, 1, 'los datos del dueño siguen intactos');
  });
  console.log('MIGRADOR: un rol que no es dueño ni BYPASSRLS no puede aplicar 012 y no deja registro ni cambios');
}

const admin = new pg.Client({ connectionString: urlFor('nova_market_test') });
await admin.connect();
try {
  for (const role of apiRoles) {
    if (!(await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount) createdApiRoles.push(role);
  }
  await admin.query(`CREATE ROLE ${ownerRole} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${password}'`);
  await admin.query(`CREATE ROLE ${otherRole} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
  for (const role of createdApiRoles) await admin.query(`CREATE ROLE ${role} NOLOGIN`);
  await admin.query(`CREATE DATABASE ${databases.a}`);
  await admin.query(`CREATE DATABASE ${databases.b} OWNER ${ownerRole}`);

  await scenarioDocker();
  await scenarioSupabaseLike();
  console.log('PASS: migration 012 and loyalty milestones validated on isolated PostgreSQL 16.');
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
