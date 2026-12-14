// Comprobación previa obligatoria de tests/postgres/test.ps1.
// Importa la configuración REAL del backend (env.js + buildPoolConfig) con el entorno
// que recibirán los validadores y aborta si el pool no apunta inequívocamente a la
// base de pruebas aislada 127.0.0.1:55432/nova_market_test. Nunca imprime contraseñas.
const expected = {
  dbTarget: 'supabase',
  host: '127.0.0.1',
  port: '55432',
  database: 'nova_market_test',
  user: 'nova_market_test_user',
};

function abort(message) {
  console.error(`PREFLIGHT ABORTA: ${message}`);
  process.exit(2);
}

// 1. La URL que reciben los validadores.
let url;
try { url = new URL(process.env.DATABASE_URL || ''); } catch { abort('DATABASE_URL ausente o inválida.'); }
const fromUrl = {
  host: url.hostname,
  port: url.port,
  database: decodeURIComponent(url.pathname.replace(/^\//, '')),
  user: decodeURIComponent(url.username),
};
for (const key of ['host', 'port', 'database', 'user']) {
  if (fromUrl[key] !== expected[key]) abort(`DATABASE_URL ${key}=${fromUrl[key]} (se esperaba ${expected[key]}).`);
}
if (url.search) abort('DATABASE_URL no debe llevar parámetros.');

// 2. La configuración efectiva de la aplicación (lo que usa el pool compartido).
const { env, loadedEnvironment } = await import('../../src/config/env.js');
const { buildPoolConfig } = await import('../../src/config/database.js');
if (loadedEnvironment.files.length) abort(`se cargaron archivos de entorno (${loadedEnvironment.files.join(', ')}); deben ignorarse.`);
const pool = buildPoolConfig(env);
const effective = { dbTarget: env.dbTarget, host: pool.host, port: String(pool.port), database: pool.database, user: pool.user };
for (const [key, value] of Object.entries(expected)) {
  if (effective[key] !== value) abort(`pool de la app ${key}=${effective[key]} (se esperaba ${value}).`);
}
if (pool.connectionString) abort('el pool no debe recibir una cadena de conexión adicional.');

console.log(`PREFLIGHT OK: ${effective.host}:${effective.port}/${effective.database} (usuario ${effective.user}, destino ${effective.dbTarget}); sin archivos .env cargados.`);
