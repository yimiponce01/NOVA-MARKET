import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { setPool, closePool } from '../../src/config/database.js';
import { BirthdayService, localDateInLima } from '../../src/services/birthday.service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');
const parsed = new URL(databaseUrl);
assert.equal(parsed.hostname, '127.0.0.1');
assert.equal(parsed.port, '55432');
assert.equal(parsed.pathname, '/nova_market_test');
assert.equal(decodeURIComponent(parsed.username), 'nova_market_test_user');

const pool = new pg.Pool({ connectionString: databaseUrl, max: 8 });
setPool(pool);
const randomDni = () => `9${String(Number.parseInt(randomUUID().replaceAll('-', '').slice(0, 8), 16) % 10_000_000).padStart(7, '0')}`;
const dni = randomDni();
const newDni = randomDni();
const createdIds = [];
const noScrall = async () => { throw new Error('a customer with a local birth date must not call Scrall'); };
try {
  const database = await pool.query('SELECT current_database() AS name, current_user AS role');
  assert.deepEqual(database.rows[0], { name: 'nova_market_test', role: 'nova_market_test_user' });
  const migration = await pool.query("SELECT 1 FROM public.schema_migration WHERE nombre='006_customer_birthdays.sql'");
  assert.equal(migration.rowCount, 1);
  const uniqueDni = await pool.query(`SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.cliente'::regclass AND i.indisunique AND i.indnatts=1 AND a.attname='dni'`);
  assert.equal(uniqueDni.rowCount, 1, 'cliente.dni needs a UNIQUE index for ON CONFLICT (dni)');

  const date = localDateInLima(new Date());
  const birthDate = `1990-${date.slice(5)}`;
  const customerId = (await pool.query(`INSERT INTO public.cliente
    (nombre,apellido,dni,fecha_nacimiento,datos_verificados,verificado_en,consentimiento_datos_en)
    VALUES ('Fixture','Cumple',$1,$2::date,TRUE,now(),now()) RETURNING id_cliente`, [dni, birthDate])).rows[0].id_cliente;
  createdIds.push(customerId);

  const service = new BirthdayService();
  const results = await Promise.all(Array.from({ length: 6 }, () => service.identify({ dni, lookup: noScrall })));
  assert.equal(results.every((result) => result.status === 'IDENTIFIED' && result.birthday === true), true);
  assert.equal(results.filter((result) => result.celebrated).length, 1);
  const repeat = await service.identify({ dni, consent: true, lookup: noScrall });
  assert.deepEqual([repeat.birthday, repeat.celebrated], [true, false]);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.felicitacion_cumpleanos WHERE id_cliente=$1 AND fecha_local=$2::date', [customerId, date])).rows[0].count, 1);
  console.log('PASS: 6 concurrent identifications -> birthday=true for all, celebrated=true exactly once; repeat celebrated=false.');

  // DATE leído como texto: sin desplazamiento por zona horaria del proceso.
  assert.equal((await service.findByDni(dni)).birthDate, birthDate);
  console.log(`PASS: fecha_nacimiento read back as ${birthDate} (no timezone shift).`);

  // Alta concurrente del mismo DNI nuevo: un solo registro gracias a ON CONFLICT (dni).
  const lookup = async (requested) => ({ dni: requested, nombres: 'Fixture', apellidoPaterno: 'Concurrente', apellidoMaterno: '', birthDate: '1985-01-02' });
  const created = await Promise.all(Array.from({ length: 4 }, () => service.identify({ dni: newDni, consent: true, lookup })));
  const ids = new Set(created.map((result) => result.customer?.id));
  assert.equal(ids.size, 1);
  createdIds.push([...ids][0]);
  const rows = (await pool.query('SELECT nombre, apellido, fecha_nacimiento::text AS birth, datos_verificados FROM public.cliente WHERE dni=$1', [newDni])).rows;
  assert.deepEqual(rows, [{ nombre: 'Fixture', apellido: 'Concurrente', birth: '1985-01-02', datos_verificados: true }]);
  console.log('PASS: 4 concurrent first-time identifications of the same DNI created exactly one customer.');
} finally {
  for (const id of createdIds) await pool.query('DELETE FROM public.cliente WHERE id_cliente=$1', [id]);
  await closePool();
}
