import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoPlan, CHRISTIAN, DEMO_PRODUCTS, OTHER_PURCHASE_COUNTS } from '../scripts/demo-data/plan.js';

const plan = buildDemoPlan({ seed: 'nova-market-analitica', until: '2026-12-12' });

test('plan DEMO: determinista por semilla y fecha final', () => {
  assert.equal(JSON.stringify(buildDemoPlan({ seed: 'nova-market-analitica', until: '2026-12-12' })), JSON.stringify(plan));
  assert.notEqual(JSON.stringify(buildDemoPlan({ seed: 'otra-semilla', until: '2026-12-12' }).sales.slice(0, 50)), JSON.stringify(plan.sales.slice(0, 50)));
  assert.throws(() => buildDemoPlan({ seed: 'x', until: '2026-02-30' }), /AAAA-MM-DD/);
});

test('plan DEMO: 50 clientes con historial en 2025 y 2026, Christian con exactamente 499 compras en 2026 y cantidades variadas', () => {
  assert.equal(plan.customers.length, 50);
  assert.equal(OTHER_PURCHASE_COUNTS.length, 49);
  assert.equal(new Set(plan.customers.map((customer) => customer.dni)).size, 50);
  assert.ok(plan.customers.every((customer) => /^\d{8}$/.test(customer.dni) && customer.birthDate && /Demo/.test(customer.nombre)));
  const christian = plan.customers.find((customer) => customer.dni === CHRISTIAN.dni);
  assert.deepEqual([christian.nombre, christian.apellido], ['Christian Demo', 'Alvarado']);
  const christianSales = plan.sales.filter((sale) => sale.customerKey === christian.key);
  assert.equal(christianSales.filter((sale) => sale.date >= '2026-01-01').length, 499);
  assert.equal(christianSales.filter((sale) => sale.date < '2026-01-01').length, CHRISTIAN.purchases2025);
  assert.ok(christianSales.every((sale) => sale.date >= '2025-01-01' && sale.date <= '2026-12-12'));
  for (const customer of plan.customers) {
    const own = plan.sales.filter((sale) => sale.customerKey === customer.key);
    assert.ok(own.some((sale) => sale.date < '2026-01-01') && own.some((sale) => sale.date >= '2026-01-01'), `${customer.key} compra en ambos años`);
  }
  const counts = plan.customers.slice(1).map((customer) => plan.sales.filter((sale) => sale.customerKey === customer.key).length);
  assert.deepEqual(counts, [...OTHER_PURCHASE_COUNTS]);
  assert.ok(new Set(counts).size > 40, 'cantidades no uniformes');
  assert.ok(Math.max(...counts) < 500);
});

test('plan DEMO: importes S/ 5-1 000, líneas coherentes, ventas anónimas irregulares en 2025 y días sin ventas', () => {
  assert.ok(plan.sales.every((sale) => sale.totalCents >= 500 && sale.totalCents <= 100000));
  assert.ok(plan.sales.every((sale) => sale.totalCents === sale.items.reduce((sum, item) => sum + item.subtotalCents, 0)));
  assert.ok(plan.sales.every((sale) => new Set(sale.items.map((item) => item.code)).size === sale.items.length));
  assert.ok(plan.sales.every((sale) => sale.payment.amountCents === sale.totalCents && (sale.payment.receivedCents ?? sale.totalCents) >= sale.totalCents));
  const anonymous = plan.sales.filter((sale) => !sale.customerKey);
  assert.ok(anonymous.length > 1000 && anonymous.every((sale) => sale.date < '2026-01-01'));
  const perDay = new Map();
  for (const sale of anonymous) perDay.set(sale.date, (perDay.get(sale.date) || 0) + 1);
  assert.ok(new Set(perDay.values()).size > 8, 'densidad irregular');
  assert.ok(!plan.sales.some((sale) => sale.date >= '2025-02-10' && sale.date <= '2025-02-19'), 'cierre de febrero sin ventas');
  assert.ok(plan.sales.some((sale) => sale.totalCents > 50000), 'incluye compras grandes');
});

test('plan DEMO: inventario nunca negativo, solo productos DEMO inactivos y turnos cuadrados', () => {
  const stock = new Map(DEMO_PRODUCTS.map((product) => [product.code, 0]));
  const events = [
    ...plan.restocks.map((restock) => ({ at: restock.at, code: restock.code, delta: restock.quantity })),
    ...plan.sales.flatMap((sale) => sale.items.map((item) => ({ at: sale.at, code: item.code, delta: -item.quantity }))),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : b.delta - a.delta));
  for (const event of events) {
    stock.set(event.code, stock.get(event.code) + event.delta);
    assert.ok(stock.get(event.code) >= 0, `${event.code} negativo en ${event.at}`);
  }
  assert.deepEqual(Object.fromEntries(stock), plan.finalStock);
  assert.ok(DEMO_PRODUCTS.every((product) => product.name.startsWith('DEMO | ') && product.code.startsWith('DEMO-AN-')));
  for (const shift of plan.shifts) {
    const cash = plan.sales.filter((sale) => sale.date === shift.date && sale.payment.method === 'EFECTIVO').reduce((sum, sale) => sum + sale.totalCents, 0);
    assert.equal(shift.expectedCents, shift.initialCents + cash);
    assert.equal(shift.differenceCents, shift.countedCents - shift.expectedCents);
    assert.ok(plan.sales.filter((sale) => sale.date === shift.date).every((sale) => sale.at >= shift.openedAt && sale.at <= shift.closedAt));
  }
});
