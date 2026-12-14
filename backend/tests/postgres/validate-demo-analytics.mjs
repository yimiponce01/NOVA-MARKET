import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Valida de extremo a extremo, en PostgreSQL 16 aislado (127.0.0.1:55432):
// generador DEMO (plan, apply idempotente y concurrente, verificación,
// clasificación heredada, reversión segura), reportes de análisis, contador de
// fidelización y exclusión de DEMO en los reportes originales. Crea bases
// desechables y las elimina al terminar. No toca ninguna base comercial.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');
const connection = new URL(databaseUrl);
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');
assert.equal(decodeURIComponent(connection.username), 'nova_market_test_user', 'Refusing to use a non-test database user.');

process.env.DOTENV_CONFIG_PATH = path.join(process.cwd(), '.env.validate-demo-missing');
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { runMigrations } = await import('../../scripts/migration-runner.js');
const { seedDatabase } = await import('../../src/services/seed.service.js');
const { buildDemoPlan, CHRISTIAN } = await import('../../scripts/demo-data/plan.js');
const store = await import('../../scripts/demo-data/store.js');
const { report } = await import('../../src/services/admin.service.js');
const { customerLoyalty } = await import('../../src/services/loyalty.service.js');
const customerService = await import('../../src/services/customer.service.js');
const salesHistory = await import('../../src/services/sales-history.service.js');

const suffix = `${process.pid}`;
const databases = { main: `nova_demo_a_${suffix}`, race: `nova_demo_b_${suffix}` };
const NOW = new Date('2026-12-13T17:00:00Z'); // 12:00 de Lima
const UNTIL = '2026-12-12';
const LABEL = 'DEMO-ANALITICA-2026';
const SEED = 'nova-market-analitica';
const silent = { log() {}, error() {} };
const PK = {
  rol: 'id_rol', usuario: 'id_usuario', cliente: 'id_cliente', categoria: 'id_categoria', producto: 'id_producto', inventario: 'id_inventario',
  movimiento_inventario: 'id_movimiento', alerta_stock: 'id_alerta', proveedor: 'id_proveedor', orden_compra: 'id_orden',
  detalle_orden_compra: 'id_detalle', lote: 'id_lote', caja: 'id_caja', cierre_caja: 'id_cierre', venta: 'id_venta',
  detalle_venta: 'id_detalle', pago: 'id_pago', comprobante: 'id_comprobante', reporte: 'id_reporte', auditoria: 'id_auditoria',
  respaldo: 'id_respaldo', felicitacion_cumpleanos: 'id_felicitacion',
};

const urlFor = (database) => { const url = new URL(databaseUrl); url.pathname = `/${database}`; return url.toString(); };
async function connect(database) {
  const client = new pg.Client({ connectionString: urlFor(database) });
  await client.connect();
  await client.query(`SET TIME ZONE 'UTC'`); // igual que el pool del backend
  return client;
}
const executor = (client) => (sql, params) => client.query(sql, params);
const ms = async (work) => { const start = performance.now(); const result = await work(); return [result, Math.round(performance.now() - start)]; };

/** Datos comerciales de partida: semilla estándar + filas DEMO-SEED antiguas + ventas reales. */
async function seedCommercialLike(client) {
  await runMigrations({ client, directory: path.join(backendRoot, 'database', 'migrations'), logger: silent });
  await seedDatabase(client, { adminPassword: 'NovaTest123!', demoPassword: 'demo-test-1', nodeEnv: 'test' });
  const ids = async (sql, params) => (await client.query(sql, params)).rows[0];
  const cashier = await ids(`SELECT id_usuario FROM usuario WHERE usuario='mlopez'`);
  const rice = await ids(`SELECT id_producto, precio_venta FROM producto WHERE codigo_barra='7750000000123'`);
  const oil = await ids(`SELECT id_producto, precio_venta FROM producto WHERE codigo_barra='7750000000789'`);
  // Réplica de los marcadores de scripts/seed-demo.js (lote heredado).
  await client.query(`
    INSERT INTO usuario(id_rol,nombre,apellido,usuario,contrasena_hash) SELECT id_rol,'Demo','Cajero','demo_cajero','x' FROM rol WHERE nombre='CAJERO';
    INSERT INTO cliente(nombre,apellido,dni,correo) VALUES ('Keiko Sofía','Fujimori Higuchi','76453210','cliente.demo@nova.test');
    INSERT INTO categoria(nombre) VALUES ('DEMO | Muestras');
    INSERT INTO producto(id_categoria,codigo_barra,nombre,precio_venta,stock_minimo)
      SELECT id_categoria,'DEMO-AGUA-01','DEMO | Agua de muestra 600 ml',2.50,4 FROM categoria WHERE nombre='DEMO | Muestras';
    INSERT INTO inventario(id_producto,stock_actual,stock_minimo) SELECT id_producto,12,4 FROM producto WHERE codigo_barra='DEMO-AGUA-01';
    INSERT INTO proveedor(ruc,nombre) VALUES ('20999999999','DEMO | Proveedor ficticio');
    INSERT INTO orden_compra(id_proveedor,estado,total,observacion) SELECT id_proveedor,'RECIBIDA',16.80,'DEMO-SEED:ORDER-RECEIVED' FROM proveedor WHERE ruc='20999999999';
    INSERT INTO lote(id_producto,id_orden,numero_lote,fecha_vencimiento,cantidad)
      SELECT p.id_producto,o.id_orden,'DEMO-LOT-001',DATE '2027-06-01',5 FROM producto p, orden_compra o WHERE p.codigo_barra='DEMO-AGUA-01' AND o.observacion='DEMO-SEED:ORDER-RECEIVED';
    INSERT INTO cierre_caja(id_caja,id_usuario,monto_inicial,observacion,estado,fecha_apertura,fecha_cierre)
      SELECT 1,id_usuario,100,'DEMO-SEED:CLOSED-SHIFT','CERRADA','2026-11-26 04:00','2026-11-26 06:00' FROM usuario WHERE usuario='demo_cajero';
  `);
  const legacySale = await ids(`INSERT INTO venta(id_cliente,id_usuario,id_caja,fecha_hora,total,estado,tipo_comprobante,serie,numero)
    SELECT c.id_cliente,u.id_usuario,1,'2026-11-26 04:25',2.50,'PAGADA','BOLETA','D001','00000001' FROM cliente c, usuario u
    WHERE c.dni='76453210' AND u.usuario='demo_cajero' RETURNING id_venta`);
  await client.query(`INSERT INTO detalle_venta(id_venta,id_producto,cantidad,precio_unitario,subtotal)
      SELECT $1,id_producto,1,2.50,2.50 FROM producto WHERE codigo_barra='DEMO-AGUA-01';
    `.trim(), [legacySale.id_venta]);
  await client.query(`INSERT INTO pago(id_venta,monto,metodo_pago,referencia) VALUES ($1,2.50,'EFECTIVO','DEMO-SEED:SALE-001')`, [legacySale.id_venta]);
  await client.query(`INSERT INTO movimiento_inventario(id_producto,tipo_movimiento,cantidad,referencia)
    SELECT id_producto,'SALIDA_VENTA',1,'DEMO-SEED:SALE-001' FROM producto WHERE codigo_barra='DEMO-AGUA-01'`);
  // Ventas reales (incluye los dos lados de la medianoche de Lima del 1 de marzo de 2026).
  const realSales = [
    ['2026-03-01 04:59:59', rice], ['2026-03-01 05:00:00', oil], ['2026-12-10 15:00:00', rice], ['2025-06-15 18:30:00', oil],
  ];
  for (const [at, product] of realSales) {
    const sale = await ids(`INSERT INTO venta(id_usuario,id_caja,fecha_hora,total,estado) VALUES ($1,1,$2,$3,'PAGADA') RETURNING id_venta`,
      [cashier.id_usuario, at, product.precio_venta]);
    await client.query(`INSERT INTO detalle_venta(id_venta,id_producto,cantidad,precio_unitario,subtotal) VALUES ($1,$2,1,$3,$3)`,
      [sale.id_venta, product.id_producto, product.precio_venta]);
    await client.query(`INSERT INTO pago(id_venta,monto,metodo_pago) VALUES ($1,$2,'EFECTIVO')`, [sale.id_venta, product.precio_venta]);
  }
  await client.query(`INSERT INTO venta(id_usuario,id_caja,total,estado) VALUES ($1,1,9.50,'EN_PROCESO')`, [cashier.id_usuario]);
}

async function maxIds(client) {
  const out = {};
  for (const [table, key] of Object.entries(PK)) out[table] = Number((await client.query(`SELECT COALESCE(max(${key}),0) AS n FROM public.${table}`)).rows[0].n);
  return out;
}
/** Huella de las filas existentes antes del generador (sin la columna id_lote_demo). */
async function fingerprint(client, limits) {
  const out = {};
  for (const [table, key] of Object.entries(PK)) {
    const columns = (await client.query(`SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) AS cols
      FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name <> 'id_lote_demo'`, [table])).rows[0].cols;
    out[table] = (await client.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h
      FROM (SELECT ${columns} FROM public.${table} WHERE ${key} <= $1) t`, [limits[table]])).rows[0];
  }
  return out;
}
const sequenceRows = async (client, table) => Number((await client.query(`SELECT count(*)::int AS n FROM public.${table}`)).rows[0].n);

async function inTransaction(client, work) {
  await client.query('BEGIN');
  try {
    await store.lockDemo(client);
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function applyOnce(client, plan) {
  return inTransaction(client, async () => {
    await store.assertDemoSchema(client);
    if (await store.findBatch(client, LABEL)) return { applied: false };
    const conflicts = await store.planConflicts(client, plan);
    assert.deepEqual(conflicts, []);
    const applied = await store.applyPlan(client, plan, { label: LABEL, description: 'validación aislada' });
    const verification = await store.verifyBatch(client, await store.findBatch(client, LABEL));
    assert.deepEqual(verification.failures, [], 'la verificación del lote pasa dentro de la transacción');
    return { applied: true, ...applied };
  });
}

async function main() {
  const plan = buildDemoPlan({ seed: SEED, until: UNTIL });
  assert.equal(plan.summary.christian2026, 499);
  assert.equal(plan.summary.christianOutside2025And2026, 0);
  assert.equal(plan.summary.customersWithBothYears, 50);
  assert.ok(plan.summary.minTotal >= 5 && plan.summary.maxTotal <= 1000);
  assert.equal(JSON.stringify(buildDemoPlan({ seed: SEED, until: UNTIL })), JSON.stringify(plan), 'plan determinista');
  console.log(`PLAN: ${plan.summary.sales} ventas (${plan.summary.sales2025} en 2025, ${plan.summary.sales2026} en 2026; ${plan.summary.anonymousSales} anónimas), ${plan.summary.lines} líneas, S/ ${plan.summary.revenue.toFixed(2)}, tickets S/ ${plan.summary.minTotal}-${plan.summary.maxTotal}, ${plan.summary.shifts} turnos`);

  const client = await connect(databases.main);
  try {
    await seedCommercialLike(client);
    const limits = await maxIds(client);
    const before = await fingerprint(client, limits);
    const realBefore = (await client.query(`SELECT count(*)::int AS n, sum(total) AS total FROM venta WHERE estado='PAGADA'`)).rows[0];

    // --- apply (una transacción) ---
    const [applied, applyMs] = await ms(() => applyOnce(client, plan));
    assert.equal(applied.applied, true);
    const batch = await store.findBatch(client, LABEL);
    const counts = await store.batchCounts(client, batch.id);
    assert.deepEqual([counts.venta, counts.detalle_venta, counts.pago, counts.comprobante, counts.cliente, counts.producto, counts.cierre_caja],
      [plan.summary.sales, plan.summary.lines, plan.summary.sales, plan.summary.sales, 50, 23, plan.summary.shifts]);
    assert.deepEqual(await fingerprint(client, limits), before, 'las filas existentes no cambian');
    console.log(`APPLY: ${applyMs} ms en una transacción; ${JSON.stringify(counts)}; filas previas intactas (huella md5 de ${Object.keys(PK).length} tablas)`);

    const verification = await store.verifyBatch(client, batch);
    assert.deepEqual(verification.failures, []);
    console.log(`VERIFY: 0 fallos; Christian ${verification.christian.y2026} compras 2026; tickets S/ ${verification.totals.min}-${verification.totals.max}; ${verification.shifts.n} turnos cuadrados`);

    // --- idempotencia ---
    const again = await applyOnce(client, plan);
    assert.equal(again.applied, false);
    assert.equal(await sequenceRows(client, 'venta'), realBefore.n + 1 + plan.summary.sales, 'reaplicar no duplica ventas (pagadas previas + 1 en proceso + DEMO)');
    console.log('IDEMPOTENCIA: segundo apply del mismo lote no inserta nada');

    // --- reportes de análisis: todos los registros forman un único conjunto ---
    const run = (type, filters) => report(type, filters, null, executor(client), { now: NOW });
    const reportCountBefore = await sequenceRows(client, 'reporte');
    const paidSql = (await client.query(`SELECT count(*)::int AS n, COALESCE(sum(total),0) AS revenue FROM venta
      WHERE estado='PAGADA' AND fecha_hora >= '2025-01-01 05:00:00'::timestamp`)).rows[0];
    const [all, allMs] = await ms(() => run('resumen', {}));
    assert.equal(all.summary.transactions, plan.summary.sales + 5, 'resumen: lote generado + 5 ventas pagadas preexistentes');
    assert.equal(all.summary.transactions, paidSql.n);
    assert.equal(Math.round(all.summary.revenue * 100), Math.round(Number(paidSql.revenue) * 100));
    assert.ok(!('notice' in all) && !('comparison' in all) && !('dataset' in all.filters), 'sin separación por procedencia');
    assert.equal((await run('resumen', { dataset: 'real' })).summary.transactions, paidSql.n, 'un parámetro dataset heredado se ignora');
    assert.equal(all.projection.revenue.status, 'ok');
    const christian = all.loyalty.customers.find((row) => row.name === `${CHRISTIAN.nombre} ${CHRISTIAN.apellido}`);
    assert.deepEqual([christian.purchases, christian.goal, christian.remaining, christian.reached, christian.dni], [499, 500, 1, false, '****8999']);
    assert.ok(all.loyalty.customers.every((row) => row.purchases < 500 && !('demoCustomer' in row)));
    console.log(`RESUMEN (${allMs} ms): ${all.summary.transactions} ventas S/ ${all.summary.revenue} = SQL; proyección 30 días S/ ${all.projection.revenue.next30Days.expected} [${all.projection.revenue.next30Days.low}-${all.projection.revenue.next30Days.high}], backtest WAPE ${all.projection.revenue.backtest?.wape}%; fidelización Christian ${christian.purchases}/${christian.goal}`);

    // Cruce independiente: meses de Lima con AT TIME ZONE (zona real de PostgreSQL) frente al desfase fijo.
    const months = await run('temporal', { granularity: 'month' });
    const reference = (await client.query(`SELECT to_char(date_trunc('month', (fecha_hora AT TIME ZONE 'UTC') AT TIME ZONE 'America/Lima'), 'YYYY-MM-DD') AS month,
        count(*)::int AS n, sum(total) AS revenue
      FROM venta WHERE estado='PAGADA' AND fecha_hora >= '2025-01-01 05:00:00'::timestamp GROUP BY 1 ORDER BY 1`)).rows;
    for (const row of reference) {
      const period = months.series.find((item) => item.period === row.month);
      assert.ok(period, row.month);
      assert.equal(period.transactions, row.n, `${row.month}: transacciones`);
      assert.equal(Math.round(period.revenue * 100), Math.round(Number(row.revenue) * 100), `${row.month}: importe`);
    }
    assert.equal(months.series.length, 24, '24 meses de 2025-01 a 2026-12');
    console.log(`TEMPORAL: ${reference.length} meses idénticos a date_trunc(... AT TIME ZONE 'America/Lima'); serie de ${months.series.length} meses`);
    for (const granularity of ['day', 'week', 'month', 'year']) {
      const [result, took] = await ms(() => run('temporal', { granularity }));
      assert.equal(result.series.reduce((sum, period) => sum + period.transactions, 0), paidSql.n, granularity);
      assert.ok(result.rows.every((row) => !('realRevenue' in row) && !('demoRevenue' in row)));
      if (granularity === 'day') {
        const closed = result.series.filter((period) => period.period >= '2025-02-10' && period.period <= '2025-02-19');
        assert.ok(closed.length === 10 && closed.every((period) => period.empty), 'cierre de febrero 2025 visible como periodo sin ventas');
        assert.ok(result.summary.emptyPeriods >= 10);
      }
      console.log(`  ${granularity}: ${result.series.length} periodos, ${result.summary.emptyPeriods} sin ventas, ${result.forecast.length} proyectados (${took} ms)`);
    }
    const midnight = await run('temporal', { granularity: 'day', from: '2026-02-28', to: '2026-03-01' });
    const midnightSql = (await client.query(`SELECT count(*) FILTER (WHERE fecha_hora < '2026-03-01 05:00:00')::int AS feb, count(*) FILTER (WHERE fecha_hora >= '2026-03-01 05:00:00')::int AS mar
      FROM venta WHERE estado='PAGADA' AND fecha_hora >= '2026-02-28 05:00:00' AND fecha_hora < '2026-03-02 05:00:00'`)).rows[0];
    assert.deepEqual(midnight.series.map((period) => [period.period, period.transactions]), [['2026-02-28', midnightSql.feb], ['2026-03-01', midnightSql.mar]]);
    console.log('MEDIANOCHE LIMA: 04:59:59 UTC -> 28/02; 05:00:00 UTC -> 01/03');

    const [categories, catMs] = await ms(() => run('categorias', { granularity: 'month' }));
    const lineSql = (await client.query(`SELECT COALESCE(sum(d.subtotal),0) AS revenue FROM detalle_venta d JOIN venta v ON v.id_venta=d.id_venta
      WHERE v.estado='PAGADA' AND v.fecha_hora >= '2025-01-01 05:00:00'::timestamp`)).rows[0];
    assert.equal(Math.round(categories.rows.reduce((sum, row) => sum + row.revenue, 0) * 100), Math.round(Number(lineSql.revenue) * 100));
    assert.equal(Math.round(categories.rows.reduce((sum, row) => sum + (row.share || 0), 0)), 100);
    const productCount = (await client.query('SELECT count(*)::int AS n FROM producto')).rows[0].n;
    const [products, prodMs] = await ms(() => run('productos-analisis', {}));
    assert.equal(products.rows.length, productCount, 'todos los productos del catálogo');
    assert.ok(products.summary.abc.A > 0 && products.summary.abc.C > 0);
    assert.equal(Math.round(products.rows.reduce((sum, row) => sum + row.revenue, 0) * 100), Math.round(Number(lineSql.revenue) * 100));
    const [demand, demandMs] = await ms(() => run('demanda-inventario', {}));
    assert.equal(demand.rows.length, productCount);
    for (const row of demand.rows.filter((item) => item.code in plan.finalStock)) assert.equal(row.stock, plan.finalStock[row.code], `${row.code}: stock final`);
    console.log(`CATEGORÍAS (${catMs} ms): ${categories.rows.length} filas, participación 100 %; PRODUCTOS (${prodMs} ms): ABC ${JSON.stringify(products.summary.abc)}, Pareto top ${products.summary.pareto.topProducts} = ${products.summary.pareto.topShare} %; DEMANDA (${demandMs} ms): ${JSON.stringify(demand.summary)}`);
    assert.equal(await sequenceRows(client, 'reporte'), reportCountBefore, 'consultas interactivas sin historial');

    // Reportes originales: también consideran todos los registros.
    const legacySales = await report('ventas', {}, null, executor(client));
    const allPaid = (await client.query(`SELECT count(*)::int AS n FROM venta WHERE estado='PAGADA'`)).rows[0].n;
    assert.equal(legacySales.rows.reduce((sum, row) => sum + row.transactions, 0), allPaid);
    const legacyInventory = await report('inventario', {}, null, executor(client));
    assert.equal(legacyInventory.rows.length, (await client.query('SELECT count(*)::int AS n FROM inventario')).rows[0].n);
    const legacyCash = await report('caja', {}, null, executor(client));
    assert.equal(legacyCash.rows.length, (await client.query('SELECT count(*)::int AS n FROM cierre_caja')).rows[0].n);
    console.log('REPORTES ORIGINALES: ventas/productos/inventario/caja incluyen todos los registros');

    // --- clasificación heredada: no cambia los reportes ---
    const legacy = await inTransaction(client, () => store.classifyLegacy(client));
    assert.deepEqual(legacy.updated, { usuario: 1, cliente: 1, categoria: 1, producto: 1, proveedor: 1, orden_compra: 1, lote: 1, cierre_caja: 1, venta: 1, movimiento_inventario: 1 });
    assert.deepEqual(await fingerprint(client, limits), before, 'clasificar no cambia el contenido');
    assert.equal((await run('resumen', {})).summary.transactions, paidSql.n, 'marcar un registro no lo excluye de los reportes');
    assert.equal((await report('ventas', {}, null, executor(client))).rows.reduce((sum, row) => sum + row.transactions, 0), allPaid);
    await assert.rejects(inTransaction(client, () => store.revertBatch(client, legacy.batch)), { code: 'DEMO_BATCH_PROTECTED' });
    const undone = await inTransaction(client, () => store.unclassifyLegacy(client));
    assert.equal(Object.values(undone.updated).reduce((a, b) => a + b, 0), 10);
    await inTransaction(client, () => store.classifyLegacy(client));
    console.log('HEREDADO: 10 filas DEMO-SEED marcadas sin cambiar contenido ni resultados de los reportes; reversible; protegido contra revert');

    // --- módulo de clientes e historial de ventas contra SQL real ---
    {
      const x = executor(client);
      const now = NOW;
      const demoList = await customerService.listCustomers({ dataset: 'demo', limit: 200 }, { now, queryExecutor: x });
      const generated = (await client.query('SELECT COUNT(*)::int AS n FROM cliente WHERE id_lote_demo=$1', [batch.id])).rows[0].n;
      const legacyCustomers = (await client.query('SELECT COUNT(*)::int AS n FROM cliente WHERE id_lote_demo IS NOT NULL AND id_lote_demo<>$1', [batch.id])).rows[0].n;
      assert.equal(generated, 50, '50 clientes en el lote generado');
      assert.equal(demoList.total, generated + legacyCustomers, 'DEMO = lote generado + heredado');
      assert.ok(demoList.rows.every((row) => row.demo && row.status === 'ACTIVO'));
      const sqlStats = (await client.query(`SELECT c.id_cliente AS id, COUNT(v.id_venta)::int AS n, COALESCE(SUM(v.total),0)::numeric AS amount,
          MAX(v.fecha_hora) AS last, COUNT(v.id_venta) FILTER (WHERE (v.fecha_hora AT TIME ZONE 'UTC' AT TIME ZONE 'America/Lima')::date >= '2026-01-01')::int AS y2026
        FROM cliente c LEFT JOIN venta v ON v.id_cliente=c.id_cliente AND v.estado='PAGADA' WHERE c.id_lote_demo IS NOT NULL GROUP BY c.id_cliente`)).rows;
      for (const expected of sqlStats) {
        const row = demoList.rows.find((entry) => entry.id === expected.id);
        assert.deepEqual([row.stats.purchases, Math.round(row.stats.amount * 100), row.stats.lastPurchase?.getTime?.() ?? new Date(row.stats.lastPurchase).getTime(), row.stats.yearPurchases],
          [expected.n, Math.round(Number(expected.amount) * 100), expected.last.getTime(), expected.y2026], `cliente ${expected.id}`);
      }
      const withTwoYears = sqlStats.filter((row) => row.n > row.y2026 && row.y2026 > 0).length;
      assert.ok(withTwoYears >= 50, 'los 50 clientes generados compran en 2025 y 2026');
      const top = await customerService.listCustomers({ dataset: 'demo', sort: 'year', limit: 1 }, { now, queryExecutor: x });
      assert.equal(top.rows[0].dni, '79898999');
      const christian = await customerService.getCustomer(top.rows[0].id, { now, queryExecutor: x });
      assert.deepEqual(christian.years.map((entry) => [entry.year, entry.purchases]), [[2025, 137], [2026, 499]]);
      assert.deepEqual([christian.loyalty.purchases, christian.loyalty.goal], [499, 500]);
      // Contador anual: un cliente con compras en 2025 y 2026 reinicia en 2026 sin perder 2025.
      const twoYear = sqlStats.find((row) => row.n > row.y2026 && row.y2026 > 0);
      const profile = await customerService.getCustomer(twoYear.id, { now, queryExecutor: x });
      const byYearSql = (await client.query(`SELECT EXTRACT(YEAR FROM (fecha_hora AT TIME ZONE 'UTC' AT TIME ZONE 'America/Lima'))::int AS year, COUNT(*)::int AS n
        FROM venta WHERE id_cliente=$1 AND estado='PAGADA' GROUP BY 1 ORDER BY 1`, [twoYear.id])).rows.map((row) => [row.year, row.n]);
      assert.deepEqual(profile.years.map((entry) => [entry.year, entry.purchases]), byYearSql);
      assert.equal(profile.loyalty.purchases, twoYear.y2026);
      const purchases = await customerService.customerPurchases(twoYear.id, { year: 2025, limit: 200 }, { queryExecutor: x });
      assert.equal(purchases.total, byYearSql.find(([year]) => year === 2025)[1]);
      const sample = purchases.rows[0];
      const sqlSample = (await client.query(`SELECT (SELECT COUNT(*) FROM detalle_venta WHERE id_venta=$1)::int AS items,
          (SELECT string_agg(DISTINCT metodo_pago, ', ') FROM pago WHERE id_venta=$1) AS methods,
          (SELECT serie FROM comprobante WHERE id_venta=$1) AS serie`, [sample.id])).rows[0];
      assert.deepEqual([sample.items, sample.paymentMethods, sample.receipt.serie], [sqlSample.items, sqlSample.methods, sqlSample.serie.trim()]);
      const history = await salesHistory.listSales({ dataset: 'demo', customerId: twoYear.id, limit: 5 }, { queryExecutor: x });
      assert.equal(history.total, twoYear.n);
      const allDemo = await salesHistory.listSales({ dataset: 'demo', limit: 1 }, { queryExecutor: x });
      assert.equal(allDemo.total, (await client.query('SELECT COUNT(*)::int AS n FROM venta WHERE id_lote_demo IS NOT NULL')).rows[0].n);
      const realOnly = await salesHistory.listSales({ dataset: 'real', limit: 200 }, { queryExecutor: x });
      assert.ok(realOnly.rows.every((row) => !row.demo));
      const detail = await salesHistory.saleDetail(sample.id, { queryExecutor: x });
      assert.equal(detail.customer.id, twoYear.id);
      assert.equal(Math.round(detail.items.reduce((sum, item) => sum + Number(item.subtotal), 0) * 100), Math.round(detail.total * 100), 'detalle cuadra con el total');
      console.log(`CLIENTES: 50 del lote generado (+${legacyCustomers} heredado) con totales, última compra y contador 2026 idénticos a SQL; ${withTwoYears} con historial en 2025 y 2026; Christian 137 (2025) + 499 (2026) -> contador 499/500; historial y detalle de ventas coherentes`);
    }

    // --- fidelización: compra real 500 desde el POS ---
    const christianId = (await client.query(`SELECT id_cliente FROM cliente WHERE dni='79898999'`)).rows[0].id_cliente;
    assert.deepEqual(pick(await customerLoyalty(christianId, { year: 2026, queryExecutor: executor(client) })), [499, 1, false, 0, 499]);
    const realSale = (await client.query(`INSERT INTO venta(id_cliente,id_usuario,id_caja,fecha_hora,total,estado)
      SELECT $1,id_usuario,1,'2026-12-13 16:00',24.90,'PAGADA' FROM usuario WHERE usuario='mlopez' RETURNING id_venta`, [christianId])).rows[0].id_venta;
    assert.deepEqual(pick(await customerLoyalty(christianId, { year: 2026, queryExecutor: executor(client) })), [500, 0, true, 1, 499]);
    console.log('FIDELIZACIÓN: Christian 499/500 -> venta real en el POS -> 500/500 (1 real + 499 DEMO); sin felicitación ni recompensa');

    // --- reversión segura ---
    await assert.rejects(inTransaction(client, () => store.revertBatch(client, batch)), { code: 'DEMO_HAS_REAL_DEPENDENCIES' });
    assert.equal((await store.batchCounts(client, batch.id)).venta, plan.summary.sales, 'reversión rechazada sin cambios');
    await client.query('DELETE FROM venta WHERE id_venta=$1', [realSale]);
    const [deleted, revertMs] = await ms(() => inTransaction(client, () => store.revertBatch(client, batch)));
    assert.equal(deleted.venta, plan.summary.sales);
    assert.equal(await store.findBatch(client, LABEL), null);
    const legacyBatch = await store.findBatch(client, store.LEGACY_LABEL);
    assert.ok(legacyBatch, 'el lote heredado sigue');
    await inTransaction(client, () => store.unclassifyLegacy(client));
    assert.deepEqual(await fingerprint(client, limits), before, 'tras revertir, las filas previas son idénticas');
    const leftovers = (await client.query(`SELECT
        (SELECT count(*) FROM venta WHERE id_venta > $1)::int AS ventas,
        (SELECT count(*) FROM producto WHERE id_producto > $2)::int AS productos,
        (SELECT count(*) FROM cliente WHERE id_cliente > $3)::int AS clientes,
        (SELECT count(*) FROM movimiento_inventario WHERE id_movimiento > $4)::int AS movimientos,
        (SELECT count(*) FROM alerta_stock WHERE id_alerta > $5)::int AS alertas,
        (SELECT count(*) FROM lote_datos_demo)::int AS lotes`,
    [limits.venta, limits.producto, limits.cliente, limits.movimiento_inventario, limits.alerta_stock])).rows[0];
    assert.deepEqual(leftovers, { ventas: 0, productos: 0, clientes: 0, movimientos: 0, alertas: 0, lotes: 0 });
    console.log(`REVERT: rechazado mientras una venta real usa un cliente DEMO; después ${revertMs} ms, ${deleted.venta} ventas eliminadas, 0 restos, filas previas idénticas`);
  } finally {
    await client.end();
  }
}
const pick = (loyalty) => [loyalty.purchases, loyalty.remaining, loyalty.reached, loyalty.realPurchases, loyalty.demoPurchases];

/** Dos generadores simultáneos con el mismo lote: uno inserta, el otro espera el bloqueo y no duplica. */
async function race() {
  const setup = await connect(databases.race);
  await seedCommercialLike(setup);
  await setup.end();
  const plan = buildDemoPlan({ seed: SEED, until: UNTIL });
  const [a, b] = [await connect(databases.race), await connect(databases.race)];
  try {
    const results = await Promise.all([applyOnce(a, plan), applyOnce(b, plan)]);
    assert.deepEqual(results.map((result) => result.applied).sort(), [false, true]);
    assert.equal((await a.query(`SELECT count(*)::int AS n FROM venta WHERE id_lote_demo IS NOT NULL`)).rows[0].n, plan.summary.sales);
    console.log('CONCURRENCIA: dos apply simultáneos -> uno inserta, el otro no duplica');
  } finally {
    await a.end();
    await b.end();
  }
}

/** CLI: lectura sin confirmación; escritura exige --confirm con el nombre exacto de la base. */
function cli(args) {
  const url = new URL(urlFor(databases.race));
  const result = spawnSync(process.execPath, ['scripts/demo-data.js', ...args], {
    cwd: backendRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      DOTENV_CONFIG_PATH: path.join(backendRoot, '.env.validate-demo-missing'),
      NODE_ENV: 'test', DB_TARGET: 'docker', DATABASE_URL: '',
      DB_HOST: url.hostname, DB_PORT: url.port, DB_NAME: databases.race,
      DB_USER: decodeURIComponent(url.username), DB_PASSWORD: decodeURIComponent(url.password),
      SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_validation_only_000000',
      CORS_ORIGINS: 'http://localhost:5173',
    },
  });
  return { status: result.status, out: result.stdout, err: result.stderr };
}
function scenarioCli() {
  const missing = cli(['apply', `--until=${UNTIL}`]);
  assert.notEqual(missing.status, 0);
  assert.match(missing.err, /DEMO_NOT_CONFIRMED/);
  const wrong = cli(['revert', '--confirm=nova_market']);
  assert.match(wrong.err, /DEMO_NOT_CONFIRMED/);
  const status = cli(['status']);
  assert.equal(status.status, 0, status.err);
  assert.match(status.out, /DEMO-ANALITICA-2026/);
  assert.doesNotMatch(status.out + status.err, new RegExp(decodeURIComponent(new URL(databaseUrl).password).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no imprime la contraseña');
  const verify = cli(['verify']);
  assert.equal(verify.status, 0, verify.err);
  assert.match(verify.out, /"correcto": true/);
  const reapply = cli(['apply', `--confirm=${databases.race}`, `--until=${UNTIL}`]);
  assert.equal(reapply.status, 0, reapply.err);
  assert.match(reapply.out, /"aplicado": false/);
  const future = cli(['plan', '--until=2999-01-01']);
  assert.match(future.err, /DEMO_INVALID_OPTION/);
  const revert = cli(['revert', `--confirm=${databases.race}`]);
  assert.equal(revert.status, 0, revert.err);
  assert.match(revert.out, /"revertido": true/);
  console.log('CLI: escritura sin --confirm o con otra base rechazada; status/verify solo lectura; apply idempotente; revert confirmado; sin contraseña en la salida');
}

const admin = await connect('nova_market_test');
try {
  for (const database of Object.values(databases)) await admin.query(`CREATE DATABASE ${database}`);
  await main();
  await race();
  scenarioCli();
  console.log('PASS: DEMO generator, analytics reports and loyalty counter validated on isolated PostgreSQL 16.');
} finally {
  for (const database of Object.values(databases)) await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  const left = (await admin.query(`SELECT count(*)::int AS n FROM pg_database WHERE datname LIKE 'nova_demo_%'`)).rows[0].n;
  console.log(`CLEANUP: ${left} bases desechables restantes`);
  await admin.end();
}
