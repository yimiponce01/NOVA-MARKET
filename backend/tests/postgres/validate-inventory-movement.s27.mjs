import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { setPool, closePool, transaction } from '../../src/config/database.js';
import { createMovement } from '../../src/services/inventory.service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test-s27.ps1.');
const parsed = new URL(databaseUrl);
assert.equal(parsed.protocol, 'postgresql:');
assert.equal(parsed.hostname, '127.0.0.1');
assert.equal(parsed.port, '55432');
assert.equal(parsed.pathname, '/nova_market_test');
assert.equal(decodeURIComponent(parsed.username), 'nova_market_test_user');

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
setPool(pool);
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
let roleId;
let userId;
let categoryId;
let productId;

try {
  const server = await pool.query("SELECT current_setting('server_version_num') AS version, current_database() AS database, current_user AS username");
  assert.equal(Math.floor(Number(server.rows[0].version) / 10000), 16);
  assert.equal(server.rows[0].database, 'nova_market_test');
  assert.equal(server.rows[0].username, 'nova_market_test_user');

  roleId = (await pool.query('INSERT INTO rol(nombre,descripcion) VALUES ($1,$2) RETURNING id_rol', [`S27-${suffix}`, 'S27 isolated inventory test role'])).rows[0].id_rol;
  userId = (await pool.query(`INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash,estado)
    VALUES ($1,'S27','Inventory',$2,'unused-test-hash','ACTIVO') RETURNING id_usuario`, [roleId, `s27_${suffix}`])).rows[0].id_usuario;
  categoryId = (await pool.query('INSERT INTO categoria(nombre,descripcion) VALUES ($1,$2) RETURNING id_categoria', [`S27-${suffix}`, 'S27 isolated inventory category'])).rows[0].id_categoria;
  productId = (await pool.query(`INSERT INTO producto(id_categoria,codigo_barra,nombre,precio_venta,stock_minimo)
    VALUES ($1,$2,'S27 Inventory Fixture',1,2) RETURNING id_producto`, [categoryId, `S27${suffix}`])).rows[0].id_producto;
  await pool.query('INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES ($1,5,2)', [productId]);

  const actor = { userId, ip: '127.0.0.1' };
  const decrease = await createMovement({ productId, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 3, reason: 'S27 isolated test' }, actor);
  assert.equal(decrease.resultingStock, 2);
  assert.equal((await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [productId])).rows[0].stock_actual, 2);
  assert.equal((await pool.query("SELECT tipo_alerta FROM alerta_stock WHERE id_producto=$1 AND estado='PENDIENTE'", [productId])).rows[0].tipo_alerta, 'STOCK_MINIMO');
  const movementsBeforeRejected = (await pool.query('SELECT count(*)::int AS count FROM movimiento_inventario WHERE id_producto=$1', [productId])).rows[0].count;
  const auditBeforeRejected = (await pool.query("SELECT count(*)::int AS count FROM auditoria WHERE id_usuario=$1 AND accion='MOVIMIENTO_INVENTARIO'", [userId])).rows[0].count;

  await assert.rejects(createMovement({ productId, type: 'AJUSTE', adjustment: 'NEGATIVO', quantity: 3, reason: 'S27 underflow' }, actor),
    (error) => error.code === 'INSUFFICIENT_STOCK' && error.status === 409
      && error.message === 'El ajuste dejaría el stock en negativo.');
  assert.equal((await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [productId])).rows[0].stock_actual, 2);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM movimiento_inventario WHERE id_producto=$1', [productId])).rows[0].count, movementsBeforeRejected);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM auditoria WHERE id_usuario=$1 AND accion='MOVIMIENTO_INVENTARIO'", [userId])).rows[0].count, auditBeforeRejected);

  const increase = await createMovement({ productId, type: 'INGRESO', quantity: 3, reason: 'S27 isolated recovery' }, actor);
  assert.equal(increase.resultingStock, 5);
  assert.equal((await pool.query('SELECT stock_actual FROM inventario WHERE id_producto=$1', [productId])).rows[0].stock_actual, 5);
  console.log('PASS: PostgreSQL 16 inventory service uses the extracted rule, persists valid movement/alert/audit, and rolls back an insufficient-stock movement.');
} finally {
  await transaction(async (db) => {
    if (productId) {
      await db.query('DELETE FROM alerta_stock WHERE id_producto=$1', [productId]);
      await db.query('DELETE FROM movimiento_inventario WHERE id_producto=$1', [productId]);
      await db.query('DELETE FROM inventario WHERE id_producto=$1', [productId]);
      await db.query('DELETE FROM producto WHERE id_producto=$1', [productId]);
    }
    if (categoryId) await db.query('DELETE FROM categoria WHERE id_categoria=$1', [categoryId]);
    if (userId) {
      await db.query("DELETE FROM auditoria WHERE id_usuario=$1 AND accion='MOVIMIENTO_INVENTARIO'", [userId]);
      await db.query('DELETE FROM usuario WHERE id_usuario=$1', [userId]);
    }
    if (roleId) await db.query('DELETE FROM rol WHERE id_rol=$1', [roleId]);
  });
  await closePool();
}
