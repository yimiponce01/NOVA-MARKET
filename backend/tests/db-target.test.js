import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { getSafeConfigSummary, loadAppConfig } from '../src/config/app-config.js';
import { loadEnvironment, readTargetArgument } from '../src/config/env-loader.js';
import {
  attachPoolHandlers, buildPoolConfig, pinSessionTimeZone, describeDbError, isConnectionError, parseUtcTimestamp,
  PG_TYPE_DATE, PG_TYPE_TIMESTAMP, setPool, transaction,
} from '../src/config/database.js';

const auth = { NODE_ENV: 'test', PORT: '0', SUPABASE_URL: 'http://127.0.0.1:16321', SUPABASE_ANON_KEY: 'sb_publishable_test_key_1234567890' };
const docker = { ...auth, DB_TARGET: 'docker', DB_HOST: '127.0.0.1', DB_PORT: '5433', DB_NAME: 'nova_market', DB_USER: 'nova_user', DB_PASSWORD: 'docker-secret' };
const supabase = { ...auth, DB_TARGET: 'supabase', DATABASE_URL: 'postgresql://pooler.ref:supa-secret@aws-0-sa-east-1.pooler.supabase.com:5432/postgres' };

test('docker usa solo DB_* con SSL desactivado por defecto', () => {
  const config = loadAppConfig({ ...docker, DATABASE_SSL: '' });
  assert.equal(config.dbTarget, 'docker');
  assert.deepEqual([config.dbHost, config.dbPort, config.dbName, config.dbUser], ['127.0.0.1', 5433, 'nova_market', 'nova_user']);
  assert.equal(config.databaseSsl, false);
  const pool = buildPoolConfig(config);
  assert.equal(pool.connectionString, undefined, 'el pool no recibe una URL que pueda imponer otros parámetros');
  assert.equal(pool.ssl, false);
  assert.equal(pool.host, '127.0.0.1');
  assert.equal(pool.port, 5433);
});

test('docker rechaza DATABASE_URL y exige las cinco variables DB_*', () => {
  assert.throws(() => loadAppConfig({ ...docker, DATABASE_URL: supabase.DATABASE_URL }), /DB_TARGET=docker no admite DATABASE_URL/);
  for (const name of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) {
    assert.throws(() => loadAppConfig({ ...docker, [name]: '' }), new RegExp(name));
  }
});

test('supabase usa solo DATABASE_URL, ignora DB_* y verifica el certificado', () => {
  const config = loadAppConfig({ ...supabase, DB_HOST: '127.0.0.1', DB_PORT: '5433', DB_NAME: 'nova_market', DB_USER: 'nova_user', DB_PASSWORD: 'docker-secret' });
  assert.equal(config.dbTarget, 'supabase');
  assert.equal(config.dbHost, 'aws-0-sa-east-1.pooler.supabase.com');
  assert.equal(config.dbPort, 5432);
  assert.equal(config.dbName, 'postgres');
  assert.equal(config.dbUser, 'pooler.ref');
  assert.equal(config.dbPassword, 'supa-secret');
  assert.equal(config.databaseSsl, true, 'SSL activo por defecto');
  const pool = buildPoolConfig(config);
  assert.deepEqual(pool.ssl, { rejectUnauthorized: true });
  assert.notEqual(pool.password, 'docker-secret');
});

test('supabase exige DATABASE_URL válida, sin parámetros, y TLS en hosts remotos', () => {
  assert.throws(() => loadAppConfig({ ...supabase, DATABASE_URL: '' }), /requiere DATABASE_URL/);
  assert.throws(() => loadAppConfig({ ...supabase, DATABASE_URL: 'mysql://u:p@h/db' }), /URL PostgreSQL válida/);
  assert.throws(() => loadAppConfig({ ...supabase, DATABASE_URL: `${supabase.DATABASE_URL}?sslmode=require` }), /no debe incluir parámetros/);
  assert.throws(() => loadAppConfig({ ...supabase, DATABASE_SSL: 'false' }), /exige DATABASE_SSL=true/);
  // Stack local de Supabase CLI: loopback sin TLS permitido.
  const local = loadAppConfig({ ...supabase, DATABASE_URL: 'postgresql://postgres:local@127.0.0.1:54322/postgres', DATABASE_SSL: 'false' });
  assert.equal(local.databaseSsl, false);
});

test('DB_TARGET ausente o desconocido falla en modo estricto; el no estricto conserva la inferencia', () => {
  const { DB_TARGET: _ignored, ...withoutTarget } = docker;
  assert.throws(() => loadAppConfig(withoutTarget), /DB_TARGET=docker.*DB_PASSWORD.*DB_TARGET=supabase.*DATABASE_URL/);
  assert.throws(() => loadAppConfig({ ...docker, DB_TARGET: 'cloud' }), /docker o supabase/);
  assert.equal(loadAppConfig({ DATABASE_URL: supabase.DATABASE_URL }, { strict: false }).dbTarget, 'supabase');
  assert.equal(loadAppConfig({}, { strict: false }).dbTarget, 'docker');
});

test('certificado CA configurable: se valida la ruta y se carga en el pool', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-ca-'));
  const caPath = path.join(directory, 'ca.pem');
  fs.writeFileSync(caPath, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');
  try {
    const config = loadAppConfig({ ...supabase, DATABASE_SSL_CA_PATH: caPath });
    const pool = buildPoolConfig(config);
    assert.equal(pool.ssl.rejectUnauthorized, true);
    assert.match(pool.ssl.ca, /BEGIN CERTIFICATE/);
    assert.throws(() => loadAppConfig({ ...supabase, DATABASE_SSL_CA_PATH: path.join(directory, 'no-existe.pem') }), /DATABASE_SSL_CA_PATH/);
    assert.throws(() => loadAppConfig({ ...docker, DATABASE_SSL_CA_PATH: caPath }), /requiere DATABASE_SSL=true/);
    const dockerTls = buildPoolConfig(loadAppConfig({ ...docker, DATABASE_SSL: 'true' }));
    assert.deepEqual(dockerTls.ssl, { rejectUnauthorized: true });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('el resumen seguro muestra el destino sin usuarios ni contraseñas', () => {
  for (const source of [docker, supabase]) {
    const summary = JSON.stringify(getSafeConfigSummary(loadAppConfig(source)));
    assert.match(summary, new RegExp(`"dbTarget":"${source.DB_TARGET}"`));
    assert.doesNotMatch(summary, /docker-secret|supa-secret|pooler\.ref|nova_user|postgresql:\/\//);
  }
});

test('cargador de entorno: capas por destino, prioridad del proceso y argumento CLI', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-env-'));
  fs.writeFileSync(path.join(root, '.env'), 'DB_TARGET=docker\nDB_HOST=127.0.0.1\nSHARED=base\nPROCESS_WINS=file\n');
  fs.writeFileSync(path.join(root, '.env.local'), 'SHARED=local\n');
  fs.writeFileSync(path.join(root, '.env.supabase'), 'SHARED=supabase\nDATABASE_URL=postgresql://u:p@db.example.test:5432/postgres\n');
  try {
    const dockerEnv = { PROCESS_WINS: 'process' };
    assert.deepEqual(loadEnvironment({ env: dockerEnv, argv: [], root }), { target: 'docker', files: ['.env', '.env.local'] });
    assert.equal(dockerEnv.SHARED, 'local');
    assert.equal(dockerEnv.PROCESS_WINS, 'process');
    assert.equal(dockerEnv.DATABASE_URL, undefined, 'docker nunca carga .env.supabase');

    const cliEnv = {};
    const loaded = loadEnvironment({ env: cliEnv, argv: ['node', 'server.js', '--db-target=supabase'], root });
    assert.deepEqual(loaded, { target: 'supabase', files: ['.env', '.env.supabase'] });
    assert.equal(cliEnv.DB_TARGET, 'supabase', 'el argumento CLI gana a DB_TARGET de .env');
    assert.equal(cliEnv.SHARED, 'supabase');
    assert.ok(cliEnv.DATABASE_URL);

    const processEnv = { DB_TARGET: 'supabase' };
    loadEnvironment({ env: processEnv, argv: [], root });
    assert.equal(processEnv.DB_TARGET, 'supabase', 'DB_TARGET del proceso gana a .env');

    const single = { DOTENV_CONFIG_PATH: path.join(root, 'no-existe.env') };
    assert.deepEqual(loadEnvironment({ env: single, argv: [], root }).files, []);
    assert.equal(single.DB_HOST, undefined, 'con DOTENV_CONFIG_PATH no se cargan otras capas');
    assert.equal(readTargetArgument(['--db-target=Docker']), 'docker');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

class FakeClient extends EventEmitter {
  constructor({ failOn = {} } = {}) {
    super();
    this.failOn = failOn;
    this.queries = [];
    this.released = undefined;
  }

  async query(sql) {
    this.queries.push(sql);
    if (this.failOn[sql]) throw this.failOn[sql];
    return { rows: [], rowCount: 0 };
  }

  release(error) {
    if (this.released !== undefined) throw new Error('release llamado dos veces');
    this.released = error ?? null;
  }
}

async function withFakeClient(client, run) {
  setPool({ connect: async () => client });
  try {
    return await run();
  } finally {
    setPool(undefined);
  }
}

const silentLogger = { messages: [], error(message) { this.messages.push(message); } };

test('transaction: confirma y devuelve la conexión sana al pool', async () => {
  const client = new FakeClient();
  const result = await withFakeClient(client, () => transaction(async (db) => { await db.query('SELECT 1'); return 'ok'; }));
  assert.equal(result, 'ok');
  assert.deepEqual(client.queries, ['BEGIN', 'SELECT 1', 'COMMIT']);
  assert.equal(client.released, null);
  assert.equal(client.listenerCount('error'), 0, 'retira su manejador de error');
});

test('transaction: un error de negocio hace ROLLBACK y conserva el error original', async () => {
  const client = new FakeClient();
  const original = Object.assign(new Error('Stock insuficiente'), { code: 'STOCK' });
  await assert.rejects(withFakeClient(client, () => transaction(async () => { throw original; })), (error) => error === original);
  assert.deepEqual(client.queries, ['BEGIN', 'ROLLBACK']);
  assert.equal(client.released, null, 'la conexión sigue siendo válida');
});

test('transaction: si el ROLLBACK falla, el error original se conserva y la conexión se destruye', async () => {
  const rollbackError = Object.assign(new Error('Connection terminated unexpectedly'), { code: '57P01' });
  const client = new FakeClient({ failOn: { ROLLBACK: rollbackError } });
  const original = new Error('violación de regla');
  const logger = { ...silentLogger, messages: [] };
  await assert.rejects(
    withFakeClient(client, () => transaction(async () => { throw original; }, { logger })),
    (error) => error === original,
  );
  assert.equal(client.released, rollbackError);
  assert.match(logger.messages[0], /ROLLBACK/);
});

test('transaction: un error de conexión no intenta ROLLBACK y descarta el cliente', async () => {
  const connectionError = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  const client = new FakeClient();
  await assert.rejects(
    withFakeClient(client, () => transaction(async () => { throw connectionError; })),
    (error) => error === connectionError,
  );
  assert.deepEqual(client.queries, ['BEGIN']);
  assert.equal(client.released, connectionError);
});

test('transaction: un error asíncrono del cliente durante la transacción lo descarta', async () => {
  const client = new FakeClient();
  const asyncError = new Error('Connection terminated');
  const queryError = new Error('canceling statement');
  await assert.rejects(withFakeClient(client, () => transaction(async () => {
    client.emit('error', asyncError);
    throw queryError;
  })), (error) => error === queryError);
  assert.equal(client.released, asyncError);
  assert.ok(!client.queries.includes('ROLLBACK'));
});

test('transaction: un fallo de COMMIT se relanza y la conexión vuelve sana tras ROLLBACK', async () => {
  const commitError = Object.assign(new Error('could not serialize access'), { code: '40001' });
  const client = new FakeClient({ failOn: { COMMIT: commitError } });
  await assert.rejects(withFakeClient(client, () => transaction(async () => 'x')), (error) => error === commitError);
  assert.deepEqual(client.queries, ['BEGIN', 'COMMIT', 'ROLLBACK']);
  assert.equal(client.released, null);
});

test('pool: los errores de conexiones inactivas se registran sin terminar el proceso ni exponer credenciales', async () => {
  const pool = new EventEmitter();
  const logger = { ...silentLogger, messages: [] };
  attachPoolHandlers(pool, logger);
  assert.doesNotThrow(() => pool.emit('error', Object.assign(
    new Error('connect failed postgresql://user:hunter2@host/db'), { code: 'ECONNRESET' },
  )));
  assert.match(logger.messages[0], /ECONNRESET/);
  assert.doesNotMatch(logger.messages[0], /hunter2/);

});

test('pool: cada sesión nueva se fija en UTC antes de entregarse y un fallo no se oculta', async () => {
  assert.equal(buildPoolConfig(loadAppConfig(docker)).onConnect, pinSessionTimeZone);
  const client = new FakeClient();
  await pinSessionTimeZone(client);
  assert.deepEqual(client.queries, ["SET TIME ZONE 'UTC'"]);
  const failure = new Error('boom');
  await assert.rejects(pinSessionTimeZone(new FakeClient({ failOn: { "SET TIME ZONE 'UTC'": failure } })), (error) => error === failure);
});

test('clasificación de errores de conexión y descripción segura', () => {
  assert.equal(isConnectionError({ code: '57P01' }), true);
  assert.equal(isConnectionError({ code: '08006' }), true);
  assert.equal(isConnectionError(new Error('Connection terminated unexpectedly')), true);
  assert.equal(isConnectionError({ code: '23505', message: 'duplicate key' }), false);
  assert.equal(describeDbError({ code: 'X', message: 'postgres://a:b@h/d' }), 'X: postgresql://***@h/d');
});

test('parsers: TIMESTAMP sin zona es UTC y DATE es texto de calendario', () => {
  assert.equal(parseUtcTimestamp('2026-12-14 00:28:47').toISOString(), '2026-12-14T00:28:47.000Z');
  assert.equal(parseUtcTimestamp('2026-12-14 00:28:47.123456').toISOString(), '2026-12-14T00:28:47.123Z');
  assert.equal(parseUtcTimestamp('infinity'), Infinity);
  assert.equal(pg.types.getTypeParser(PG_TYPE_TIMESTAMP)('2026-01-01 05:00:00').toISOString(), '2026-01-01T05:00:00.000Z');
  assert.equal(pg.types.getTypeParser(PG_TYPE_DATE)('2026-12-13'), '2026-12-13');
  assert.equal(pg.defaults.parseInputDatesAsUTC, true);
});
