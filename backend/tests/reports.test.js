import test from 'node:test';
import assert from 'node:assert/strict';
import { exportReportCsv, report } from '../src/services/admin.service.js';
import { SalesReportStrategy } from '../src/services/reports/sales-report.strategy.js';
import { ProductsReportStrategy } from '../src/services/reports/products-report.strategy.js';
import { InventoryReportStrategy } from '../src/services/reports/inventory-report.strategy.js';
import { CashReportStrategy } from '../src/services/reports/cash-report.strategy.js';

const strategies = [
  new SalesReportStrategy(),
  new ProductsReportStrategy(),
  new InventoryReportStrategy(),
  new CashReportStrategy(),
];

test('cada estrategia declara un tipo y ejecuta únicamente su propia consulta', async () => {
  const expectedTables = ['FROM venta v', 'FROM producto p', 'FROM inventario i', 'FROM cierre_caja cc'];
  for (const [index, strategy] of strategies.entries()) {
    let calls = 0;
    let sql = '';
    const rows = [{ reportType: strategy.type }];
    const result = await strategy.generate({}, async (query) => {
      calls += 1;
      sql = query;
      return { rows };
    });
    assert.equal(strategy.type, ['ventas', 'productos', 'inventario', 'caja'][index]);
    assert.equal(calls, 1);
    assert.match(sql, new RegExp(expectedTables[index]));
    assert.deepEqual(result, rows);
  }
});

test('estrategias de ventas y caja filtran por días comerciales de Lima con el día final inclusivo', async () => {
  for (const strategy of [strategies[0], strategies[3]]) {
    let captured;
    await strategy.generate({ from: '2026-01-02', to: '2026-01-09' }, async (sql, params) => {
      captured = { sql, params };
      return { rows: [] };
    });
    // 02/01 00:00 Lima = 02/01 05:00 UTC; el 09/01 se incluye completo hasta 10/01 05:00 UTC.
    assert.deepEqual(captured.params, ['2026-01-02 05:00:00', '2026-01-10 05:00:00']);
    assert.match(captured.sql, />= \$1::timestamp/);
    assert.match(captured.sql, /< \$2::timestamp/);
  }
  await assert.rejects(
    strategies[0].generate({ from: '2026-02-30' }, async () => ({ rows: [] })),
    (error) => error.status === 422 && error.code === 'INVALID_DATE_FILTER',
  );
  await assert.rejects(
    strategies[3].generate({ from: '2026-01-09', to: '2026-01-02' }, async () => ({ rows: [] })),
    (error) => error.status === 422,
  );
});

test('servicio despacha por registro, registra historial y conserva el contrato de respuesta', async () => {
  const calls = [];
  const rows = [{ date: '2026-01-01', transactions: 2, units: 3, total: 12 }];
  const executor = async (sql, params) => {
    calls.push({ sql, params });
    return calls.length === 1 ? { rows } : { rows: [] };
  };

  const result = await report('ventas', { from: '2026-01-01' }, 42, executor);

  assert.deepEqual(Object.keys(result).sort(), ['generatedAt', 'rows', 'type']);
  assert.equal(result.type, 'ventas');
  assert.equal(Number.isNaN(Date.parse(result.generatedAt)), false);
  assert.deepEqual(result.rows, rows);
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /INSERT INTO reporte/);
  assert.deepEqual(calls[1].params, [42, 'Reporte de ventas', 'VENTAS', 'Registros generados: 1']);
});

test('tipo desconocido devuelve REPORT_NOT_FOUND sin ejecutar consultas ni registrar historial', async () => {
  let calls = 0;
  await assert.rejects(
    report('desconocido', {}, 42, async () => { calls += 1; return { rows: [] }; }),
    (error) => error.status === 404 && error.code === 'REPORT_NOT_FOUND',
  );
  assert.equal(calls, 0);
});

test('error de la consulta de estrategia se propaga y no genera historial', async () => {
  const failure = new Error('database unavailable');
  let calls = 0;
  await assert.rejects(
    report('inventario', {}, 42, async () => { calls += 1; throw failure; }),
    (error) => error === failure,
  );
  assert.equal(calls, 1);
});

test('error al registrar historial se propaga y no devuelve un reporte exitoso', async () => {
  const failure = new Error('history insert failed');
  let calls = 0;
  await assert.rejects(
    report('productos', {}, 42, async () => {
      calls += 1;
      if (calls === 1) return { rows: [{ id: 1, product: 'Producto', units: 1, total: 2 }] };
      throw failure;
    }),
    (error) => error === failure,
  );
  assert.equal(calls, 2);
});

test('exportación CSV conserva filtros, escapa celdas y registra una sola ejecución', async () => {
  const calls = [];
  const original = '=1+1';
  const rows = [{ product: 'A, "B"', note: 'línea 1\r\nlínea 2', formula: original, plus: '+1+1', minus: '-1+1', evasive: '\t@SUM(A1:A2)', carriage: '\r=CMD()', newline: '\n+2' }];
  const result = await exportReportCsv('ventas', { from: '2026-01-01' }, 42, {
    featureEnabled: true,
    queryExecutor: async (sql, params) => {
      calls.push({ sql, params });
      return calls.length === 1 ? { rows } : { rows: [] };
    },
  });
  assert.equal(result.contentType, 'text/csv; charset=utf-8');
  assert.match(result.csv, /"A, ""B"""/);
  assert.match(result.csv, /"línea 1\r\nlínea 2"/);
  assert.match(result.csv, /"'=1\+1"/);
  assert.match(result.csv, /"'\+1\+1"/);
  assert.match(result.csv, /"'-1\+1"/);
  assert.match(result.csv, /"'\t@SUM\(A1:A2\)"/);
  assert.match(result.csv, /"'\r=CMD\(\)"/);
  assert.match(result.csv, /"'\n\+2"/);
  assert.equal(rows[0].formula, original, 'no altera el objeto recibido ni los datos de origen');
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /INSERT INTO reporte/);
  assert.deepEqual(calls[0].params, ['2026-01-01 05:00:00']);
});

test('exportación CSV deshabilitada rechaza sin consultar reportes ni insertar historial', async () => {
  let calls = 0;
  await assert.rejects(exportReportCsv('ventas', {}, 42, {
    featureEnabled: false,
    queryExecutor: async () => { calls += 1; return { rows: [] }; },
  }), (error) => error.status === 503 && error.code === 'FEATURE_DISABLED');
  assert.equal(calls, 0);
});

test('exportación sin filas conserva encabezados conocidos del reporte', async () => {
  let calls = 0;
  const result = await exportReportCsv('inventario', {}, 42, {
    featureEnabled: true,
    queryExecutor: async () => { calls += 1; return { rows: [] }; },
  });
  assert.match(result.csv, /^"product","category","stock","minimumStock","price","value"$/);
  assert.equal(calls, 2, 'una consulta de reporte y un registro de historial');
});
