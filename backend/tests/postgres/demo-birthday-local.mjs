import assert from 'node:assert/strict';
import pg from 'pg';
import { setPool, closePool } from '../../src/config/database.js';
import { BirthdayService, localDateInLima } from '../../src/services/birthday.service.js';
import { lookupScrall } from '../../src/services/scrall.service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must point to the isolated local PostgreSQL test database.');

const target = new URL(databaseUrl);
assert.deepEqual(
  [target.hostname, target.port, target.pathname, decodeURIComponent(target.username)],
  ['127.0.0.1', '55432', '/nova_market_test', 'nova_market_test_user'],
  'Refusing to run outside the authorized local test database.',
);

const fixtureDni = '00000000';
const fixtureMarker = 'NOVA MARKET CLIENTE FICTICIO';
const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
setPool(pool);

try {
  const identity = (await pool.query(
    'SELECT current_database() AS database_name, current_user AS role_name',
  )).rows[0];
  assert.deepEqual(identity, {
    database_name: 'nova_market_test',
    role_name: 'nova_market_test_user',
  });

  assert.equal((await pool.query(
    "SELECT 1 FROM public.schema_migration WHERE nombre='006_customer_birthdays.sql'",
  )).rowCount, 1, 'Migration 006 must be present before running this demo.');

  const previous = await pool.query(
    'SELECT id_cliente, nombre, apellido FROM public.cliente WHERE dni=$1',
    [fixtureDni],
  );
  if (previous.rowCount) {
    const fixture = previous.rows[0];
    assert.match(fixture.nombre, new RegExp(fixtureMarker));
    assert.match(fixture.apellido, /DATOS$/);
    await pool.query('DELETE FROM public.cliente WHERE id_cliente=$1', [fixture.id_cliente]);
    console.log('PASS: refreshed only the prior, explicitly marked fictional fixture.');
  }

  const date = localDateInLima(new Date());
  const birthDate = `2000-${date.slice(5)}`;
  const calls = [];
  const lookup = (dni) => lookupScrall(dni, {
    apiKey: 'local-test-adapter-key',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({
        message: 'found data',
        result: {
          nuDni: fixtureDni,
          preNombres: 'NOVA MARKET CLIENTE FICTICIO',
          apePaterno: 'PRUEBA',
          apeMaterno: 'DATOS',
          feNacimiento: birthDate,
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });

  const service = new BirthdayService();
  const first = await service.identify({ dni: fixtureDni, consent: true, lookup });
  assert.equal(first.status, 'IDENTIFIED');
  assert.deepEqual([first.birthday, first.celebrated], [true, true]);
  assert.match(first.customer.name, /NOVA MARKET CLIENTE FICTICIO/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.scrall.net/v1/reniec/basico');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Basic local-test-adapter-key');
  assert.deepEqual(JSON.parse(calls[0].options.body), { dni: fixtureDni });
  console.log(`PASS: fake provider payload parsed and customer identified; dynamic Lima date=${date}.`);

  const persisted = (await pool.query(
    `SELECT nombre, apellido, fecha_nacimiento::text AS birth_date,
            datos_verificados, consentimiento_datos_en IS NOT NULL AS consented
     FROM public.cliente WHERE dni=$1`,
    [fixtureDni],
  )).rows[0];
  assert.deepEqual(persisted, {
    nombre: 'NOVA MARKET CLIENTE FICTICIO',
    apellido: 'PRUEBA DATOS',
    birth_date: birthDate,
    datos_verificados: true,
    consented: true,
  });

  const second = await service.identify({ dni: fixtureDni, consent: true, lookup });
  assert.equal(second.status, 'IDENTIFIED');
  assert.deepEqual([second.birthday, second.celebrated], [true, false]);
  assert.equal(calls.length, 1, 'Verified fixture must not be sent to the provider again.');

  const greetingCount = (await pool.query(
    `SELECT count(*)::int AS count
     FROM public.felicitacion_cumpleanos f
     JOIN public.cliente c USING (id_cliente)
     WHERE c.dni=$1 AND f.fecha_local=$2::date`,
    [fixtureDni, date],
  )).rows[0].count;
  assert.equal(greetingCount, 1);

  console.log(`PASS: PostgreSQL fixture persisted as ${fixtureMarker}; date=${birthDate}; consent recorded.`);
  console.log('PASS: first identification earned one greeting; repeat returned celebrated=false with no duplicate.');
  console.log('FIXTURE: retained only the marked fictional customer in nova_market_test for local POS review.');
} finally {
  await closePool();
}
