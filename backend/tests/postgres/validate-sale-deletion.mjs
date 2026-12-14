import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Valida «Eliminar venta» (eliminación lógica) en PostgreSQL 16 aislado
// (127.0.0.1:55432): bloqueos reales con eliminaciones simultáneas, atomicidad
// ante un fallo a mitad de la operación, turno cerrado y plazo vencido.
// Usa una base desechable que crea y elimina; no toca nova_market.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');
const connection = new URL(databaseUrl);
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');

process.env.DOTENV_CONFIG_PATH = path.join(process.cwd(), '.env.validate-sale-deletion-missing');
const { runMigrations } = await import('../../scripts/migration-runner.js');
const { setPool, closePool, attachPoolHandlers } = await import('../../src/config/database.js');
const { deleteSale, saleDeletionStatus, notDeletedSaleSql, deletedSaleSql } = await import('../../src/services/sale-deletion.service.js');
const { getShiftSummary } = await import('../../src/services/cash.service.js');
const { listSales } = await import('../../src/services/sales-history.service.js');

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const database = `nova_del_${process.pid}`;
const urlFor = (name) => { const url = new URL(databaseUrl); url.pathname = `/${name}`; return url.toString(); };
const silent = { log() {}, error() {} };

const admin = new pg.Client({ connectionString: urlFor('nova_market_test') });
await admin.connect();
await admin.query(`CREATE DATABASE ${database}`);
// Igual que el backend: sesión en UTC (los TIMESTAMP guardan hora UTC).
// Mismo manejador de errores que el pool de producción: un cliente inactivo terminado por el DROP ... WITH (FORCE)
// del desmontaje no debe tumbar el proceso con un evento 'error' sin gestionar (fallo intermitente observado).
const pool = attachPoolHandlers(new pg.Pool({ connectionString: urlFor(database), max: 10, options: '-c TimeZone=UTC' }));
try {
  const setup = await pool.connect();
  try {
    await runMigrations({ client: setup, directory: path.join(backendRoot, 'database', 'migrations'), logger: silent });
  } finally { setup.release(); }
  await pool.query(`
    INSERT INTO rol(nombre) VALUES ('ADMINISTRADOR'), ('CAJERO');
    INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash) VALUES (1,'Admin','Prueba','admin_del','x'), (2,'Caja','Prueba','cajero_del','x');
    INSERT INTO caja(codigo) VALUES ('CAJA-01');
    INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial,fecha_apertura) VALUES (1,2,100, now() AT TIME ZONE 'UTC' - interval '1 hour');
    INSERT INTO categoria(nombre) VALUES ('Abarrotes');
    INSERT INTO producto(id_categoria,codigo_barra,nombre,precio_venta,stock_minimo) VALUES (1,'A1','Arroz',10,2), (1,'B1','Aceite',8,2);
    INSERT INTO inventario(id_producto,stock_actual,stock_minimo) VALUES (1,50,2), (2,30,2);
    INSERT INTO cliente(nombre,apellido,dni) VALUES ('Ana','Compradora','40000001');
  `);
  setPool(pool);
  const actor = { userId: 1, ip: '127.0.0.1' };

  /** Venta confirmada como lo hace confirmSale: detalle, pago aprobado, stock descontado y SALIDA_VENTA. */
  async function confirmedSale({ lines = [[1, 2, 10], [2, 1, 8]], minutesAgo = 0 } = {}) {
    const total = lines.reduce((sum, [, qty, price]) => sum + qty * price, 0);
    const id = (await pool.query(`INSERT INTO venta(id_usuario,id_caja,id_cliente,total,estado,fecha_hora,tipo_comprobante,serie,numero)
      VALUES (2,1,1,$1,'PAGADA', now() AT TIME ZONE 'UTC' - make_interval(mins => $2), 'BOLETA','B001',lpad(nextval('venta_id_venta_seq')::text, 8, '0'))
      RETURNING id_venta`, [total, minutesAgo])).rows[0].id_venta;
    for (const [product, qty, price] of lines) {
      await pool.query('INSERT INTO detalle_venta(id_venta,id_producto,cantidad,precio_unitario,subtotal) VALUES ($1,$2,$3,$4,$5)', [id, product, qty, price, qty * price]);
      await pool.query('UPDATE inventario SET stock_actual = stock_actual - $2 WHERE id_producto=$1', [product, qty]);
      await pool.query(`INSERT INTO movimiento_inventario(id_producto,id_usuario,tipo_movimiento,cantidad,motivo,referencia,fecha)
        VALUES ($1,2,'SALIDA_VENTA',$2,'Venta confirmada',$3, now() AT TIME ZONE 'UTC' - make_interval(mins => $4))`, [product, qty, `VENTA-${id}`, minutesAgo]);
    }
    await pool.query(`INSERT INTO pago(id_venta,monto,metodo_pago,estado) VALUES ($1,$2,'EFECTIVO','APROBADO')`, [id, total]);
    await pool.query(`INSERT INTO comprobante(id_venta,tipo,serie,numero,monto_total,estado) VALUES ($1::bigint,'BOLETA','B001',lpad($1::bigint::text,8,'0'),$2,'GENERADO')`, [id, total]);
    return { id: Number(id), total };
  }
  const stock = async () => Object.fromEntries((await pool.query('SELECT id_producto, stock_actual FROM inventario ORDER BY 1')).rows.map((r) => [r.id_producto, r.stock_actual]));

  // 1. Plazo y eliminaciones simultáneas: exactamente una prospera.
  const sale = await confirmedSale();
  const status = await saleDeletionStatus(sale.id);
  assert.equal(status.allowed, true);
  assert.ok(status.secondsLeft > 290 && status.secondsLeft <= 300, JSON.stringify(status));
  const shiftId = (await pool.query(`SELECT id_cierre FROM cierre_caja WHERE estado='ABIERTA'`)).rows[0].id_cierre;
  const expectedBefore = (await getShiftSummary(shiftId)).expectedCash;
  const stockBefore = await stock();
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => deleteSale(sale.id, actor)));
  const ok = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(ok.length, 1, '6 eliminaciones simultáneas: una sola prospera');
  assert.ok(rejected.every((r) => r.reason.code === 'SALE_ALREADY_DELETED'), JSON.stringify(rejected.map((r) => r.reason.code)));
  const stockAfter = await stock();
  assert.deepEqual(stockAfter, { 1: stockBefore[1] + 2, 2: stockBefore[2] + 1 }, 'stock repuesto una sola vez');
  const moves = (await pool.query(`SELECT tipo_movimiento, id_producto, cantidad FROM movimiento_inventario WHERE referencia=$1 ORDER BY id_movimiento`, [`VENTA-${sale.id}`])).rows;
  assert.deepEqual(moves.filter((m) => m.tipo_movimiento === 'INGRESO').map((m) => [m.id_producto, m.cantidad]), [[1, 2], [2, 1]]);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM auditoria WHERE accion='VENTA_ELIMINADA'`)).rows[0].n, 1);
  const kept = (await pool.query(`SELECT (SELECT estado FROM venta WHERE id_venta=$1) AS estado,
      (SELECT count(*)::int FROM detalle_venta WHERE id_venta=$1) AS detalles, (SELECT count(*)::int FROM pago WHERE id_venta=$1) AS pagos,
      (SELECT count(*)::int FROM comprobante WHERE id_venta=$1) AS comprobantes`, [sale.id])).rows[0];
  assert.deepEqual(kept, { estado: 'ANULADA', detalles: 2, pagos: 1, comprobantes: 1 });
  assert.equal(Math.abs(Math.round(((await getShiftSummary(shiftId)).expectedCash - (expectedBefore - sale.total)) * 100)), 0);
  console.log(`PASS: 6 eliminaciones simultáneas -> 1 éxito, 5 SALE_ALREADY_DELETED; stock repuesto una vez; venta ANULADA con detalle, pago y comprobante conservados; efectivo esperado -S/ ${sale.total}`);

  // 2. Condiciones SQL de ocultación (PostgreSQL real).
  const draft = (await pool.query(`INSERT INTO venta(id_usuario,id_caja,total,estado) VALUES (2,1,0,'ANULADA') RETURNING id_venta`)).rows[0].id_venta;
  const visible = (await pool.query(`SELECT id_venta FROM venta v WHERE ${notDeletedSaleSql('v')} ORDER BY 1`)).rows.map((r) => Number(r.id_venta));
  const hidden = (await pool.query(`SELECT id_venta FROM venta v WHERE ${deletedSaleSql('v')} ORDER BY 1`)).rows.map((r) => Number(r.id_venta));
  assert.deepEqual(hidden, [sale.id]);
  assert.ok(visible.includes(Number(draft)) && !visible.includes(sale.id), 'una anulación normal (sin pago) sigue visible; la eliminada no');
  console.log('PASS: la venta eliminada se oculta; una anulación sin pago sigue visible');

  // 2b. Historial por cliente con dataset=all (PostgreSQL real). pg-mem no ejecuta esta
  // consulta («lookups on joins»), por eso integration.test.js la cubre con dataset=real.
  for (const dataset of ['all', 'real']) {
    const byCustomer = await listSales({ customerId: 1, dataset }, { queryExecutor: (text, params) => pool.query(text, params) });
    assert.ok(!byCustomer.rows.some((row) => row.id === Number(sale.id)), `historial por cliente (${dataset}) no lista la venta eliminada`);
    assert.equal(byCustomer.total, byCustomer.rows.length, `total coherente con las filas (${dataset})`);
  }
  console.log('PASS: historial por cliente (dataset=all y real) excluye la venta eliminada');

  // 3. Atomicidad: si falla a mitad (inventario ausente del 2.º producto), no queda nada a medias.
  const partial = await confirmedSale();
  const before = await stock();
  await pool.query('ALTER TABLE inventario DISABLE TRIGGER USER');
  const savedInventory = (await pool.query('DELETE FROM inventario WHERE id_producto=2 RETURNING *')).rows[0];
  await assert.rejects(deleteSale(partial.id, actor), { code: 'INVENTORY_NOT_FOUND' });
  await pool.query('INSERT INTO inventario(id_inventario,id_producto,stock_actual,stock_minimo) VALUES ($1,$2,$3,$4)', [savedInventory.id_inventario, 2, savedInventory.stock_actual, savedInventory.stock_minimo]);
  await pool.query('ALTER TABLE inventario ENABLE TRIGGER USER');
  assert.equal((await pool.query('SELECT estado FROM venta WHERE id_venta=$1', [partial.id])).rows[0].estado, 'PAGADA');
  assert.deepEqual(await stock(), before, 'el stock del primer producto no quedó repuesto a medias');
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM movimiento_inventario WHERE referencia=$1 AND tipo_movimiento='INGRESO'`, [`VENTA-${partial.id}`])).rows[0].n, 0);
  console.log('PASS: un fallo a mitad de la eliminación revierte toda la transacción (venta PAGADA, stock y movimientos intactos)');

  // 4. Plazo vencido (validado en el backend).
  const late = await confirmedSale({ minutesAgo: 6 });
  assert.deepEqual([(await saleDeletionStatus(late.id)).allowed, (await saleDeletionStatus(late.id)).secondsLeft], [false, 0]);
  await assert.rejects(deleteSale(late.id, actor), { code: 'SALE_DELETION_EXPIRED' });
  console.log('PASS: confirmada hace 6 minutos -> SALE_DELETION_EXPIRED');

  // 5. Turno de caja cerrado: no se recalcula un cierre ya guardado.
  const closedShiftSale = await confirmedSale();
  await pool.query(`UPDATE cierre_caja SET estado='CERRADA', fecha_cierre=now() AT TIME ZONE 'UTC' WHERE estado='ABIERTA'`);
  await assert.rejects(deleteSale(closedShiftSale.id, actor), { code: 'CASH_SHIFT_CLOSED' });
  assert.equal((await pool.query('SELECT estado FROM venta WHERE id_venta=$1', [closedShiftSale.id])).rows[0].estado, 'PAGADA');
  console.log('PASS: turno cerrado -> CASH_SHIFT_CLOSED sin cambios');
  console.log('PASS: sale deletion validated on isolated PostgreSQL 16.');
} finally {
  await closePool();
  await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await admin.end();
}
