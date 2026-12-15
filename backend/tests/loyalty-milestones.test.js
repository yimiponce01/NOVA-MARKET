import test from 'node:test';
import assert from 'node:assert/strict';
import { BirthdayService } from '../src/services/birthday.service.js';
import { LOYALTY_MILESTONES, LoyaltyMilestoneService, milestoneFor, nextMilestoneAfter } from '../src/services/loyalty.service.js';

// Hoy en Lima: 2026-12-14 (14:00 UTC = 09:00 Lima).
const NOW = () => new Date('2026-12-14T14:00:00Z');
const BIRTHDAY_TODAY = '1991-12-14';
const NOT_BIRTHDAY = '1991-02-17';

/**
 * Doble de PostgreSQL para identificación + fidelidad. Cede el turno antes de
 * cada consulta para intercalar consultas simultáneas; las inserciones con
 * ON CONFLICT y la UNIQUE (id_cliente, hito) se aplican de forma atómica.
 */
function fakeDatabase({ loyaltyTable = true } = {}) {
  const customers = new Map();
  const purchases = new Map();
  const adjustments = new Map();
  const greetings = new Set();
  const recognitions = [];
  const statements = [];
  let nextId = 1;
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const db = {
    async query(sql, params) {
      statements.push(sql);
      await tick();
      if (/FROM public\.cliente WHERE dni = \$1/.test(sql)) {
        const row = customers.get(params[0]);
        return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO public.felicitacion_cumpleanos')) {
        const key = `${params[0]}:${params[1]}`;
        if (greetings.has(key)) return { rows: [], rowCount: 0 };
        greetings.add(key);
        return { rows: [{ id_felicitacion: greetings.size }], rowCount: 1 };
      }
      if (/count\(\*\)::int AS purchases FROM public\.venta/.test(sql)) {
        assert.match(sql, /estado = 'PAGADA'/);
        assert.doesNotMatch(sql, /id_lote_demo/, 'cuenta todas las ventas, sin separar por procedencia');
        return { rows: [{ purchases: purchases.get(params[0]) || 0 }], rowCount: 1 };
      }
      if (sql.includes('FROM public.ajuste_compras_demo')) return { rows: [{ adjustment: adjustments.get(params[0]) || 0 }], rowCount: 1 };
      if (sql.includes('reconocimiento_fidelidad') && !loyaltyTable) {
        throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
      }
      if (sql.includes('INSERT INTO public.reconocimiento_fidelidad')) {
        const [customerId, threshold, count] = params;
        if (recognitions.some((row) => row.customerId === customerId && row.threshold >= threshold)) return { rows: [], rowCount: 0 };
        recognitions.push({ customerId, threshold, count });
        return { rows: [{ id_reconocimiento: recognitions.length }], rowCount: 1 };
      }
      if (sql.includes('max(hito)::int AS hito')) {
        const values = recognitions.filter((row) => row.customerId === params[0]).map((row) => row.threshold);
        return { rows: [{ hito: values.length ? Math.max(...values) : null }], rowCount: 1 };
      }
      if (/^\s*(UPDATE|DELETE)/i.test(sql)) throw new Error('la identificación no modifica ventas ni clientes');
      throw new Error(`Unexpected SQL ${sql}`);
    },
  };
  return {
    customers, purchases, adjustments, greetings, recognitions, statements,
    seed({ purchases: count = 0, ...row }) {
      const stored = { id: nextId++, ...row };
      customers.set(row.dni, stored);
      purchases.set(stored.id, count);
      return stored;
    },
    runTransaction: async (work) => work(db),
  };
}

const serviceFor = (database) => new BirthdayService({ runTransaction: database.runTransaction, now: NOW, logger: { warn() {} } });
const noScrall = async () => { throw new Error('un cliente local con fecha de nacimiento no consulta Scrall'); };
const identify = (service, dni) => service.identify({ dni, lookup: noScrall });

test('hitos: 500, 1000, 1500 y 2000 con el más alto alcanzado', () => {
  assert.deepEqual(LOYALTY_MILESTONES.map((m) => [m.threshold, m.title]), [
    [500, 'Cliente más fiel'], [1000, 'Cliente legendario'], [1500, 'Cliente de honor'], [2000, 'Cliente extraordinario'],
  ]);
  assert.equal(milestoneFor(0), null);
  assert.equal(milestoneFor(499), null);
  assert.equal(milestoneFor(500).threshold, 500);
  assert.equal(milestoneFor(636).threshold, 500, '636 compras → hito 500');
  assert.equal(milestoneFor(1350).threshold, 1000, '1350 compras → hito 1000, no 500');
  assert.equal(milestoneFor(1500).title, 'Cliente de honor');
  assert.equal(milestoneFor(5000).title, 'Cliente extraordinario');
  assert.deepEqual(nextMilestoneAfter(636), { threshold: 1000, title: 'Cliente legendario', remaining: 364 });
  assert.deepEqual(nextMilestoneAfter(120), { threshold: 500, title: 'Cliente más fiel', remaining: 380 });
  assert.equal(nextMilestoneAfter(2000), null);
});

test('caso 1: cumple años con 636 compras → solo cumpleaños; el hito no se registra ese día', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Ana', apellido: 'Fiel', dni: '10000001', birthDate: BIRTHDAY_TODAY, purchases: 636 });
  const result = await identify(serviceFor(database), '10000001');
  assert.deepEqual([result.birthday, result.celebrated], [true, true], 'celebración de cumpleaños intacta');
  assert.equal(result.loyalty.purchases, 636);
  assert.equal(result.loyalty.milestone.threshold, 500);
  assert.equal(result.loyalty.celebrated, false, 'no hay celebración de fidelidad el día del cumpleaños');
  assert.equal(database.recognitions.length, 0, 'el hito queda pendiente para otro día');

  // Al día siguiente (no es su cumpleaños) sí se celebra el hito pendiente.
  const tomorrow = new BirthdayService({ runTransaction: database.runTransaction, now: () => new Date('2026-12-15T14:00:00Z'), logger: { warn() {} } });
  const next = await identify(tomorrow, '10000001');
  assert.deepEqual([next.birthday, next.loyalty.celebrated, next.loyalty.milestone.threshold], [false, true, 500]);
});

test('caso 2: no cumple años y tiene exactamente 500 compras → celebración de fidelidad', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Luis', apellido: 'Quinientos', dni: '10000002', birthDate: NOT_BIRTHDAY, purchases: 500 });
  const result = await identify(serviceFor(database), '10000002');
  assert.deepEqual([result.birthday, result.celebrated], [false, false]);
  assert.deepEqual(result.loyalty, {
    purchases: 500,
    milestone: { threshold: 500, title: 'Cliente más fiel' },
    nextMilestone: { threshold: 1000, title: 'Cliente legendario', remaining: 500 },
    celebrated: true,
    recognized: true,
  });
  assert.deepEqual(database.recognitions, [{ customerId: 1, threshold: 500, count: 500 }]);
});

test('caso 3: no cumple años y tiene menos de 500 compras → sin celebración', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Rosa', apellido: 'Normal', dni: '10000003', birthDate: NOT_BIRTHDAY, purchases: 499 });
  const result = await identify(serviceFor(database), '10000003');
  assert.deepEqual([result.birthday, result.celebrated, result.loyalty.celebrated, result.loyalty.milestone], [false, false, false, null]);
  assert.deepEqual(result.loyalty.nextMilestone, { threshold: 500, title: 'Cliente más fiel', remaining: 1 });
  assert.equal(database.recognitions.length, 0);
});

test('casos 4 y 5: 636 compras reconoce 500; 1350 compras reconoce 1000', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Christian Dominguez', apellido: 'Alvarado', dni: '79898999', birthDate: NOT_BIRTHDAY, purchases: 636 });
  database.seed({ nombre: 'Mil', apellido: 'Trescientos', dni: '10001350', birthDate: NOT_BIRTHDAY, purchases: 1350 });
  const service = serviceFor(database);
  const christian = await identify(service, '79898999');
  assert.deepEqual([christian.customer.name, christian.loyalty.purchases, christian.loyalty.milestone.threshold, christian.loyalty.celebrated],
    ['Christian Dominguez Alvarado', 636, 500, true]);
  const legend = await identify(service, '10001350');
  assert.deepEqual([legend.loyalty.milestone.threshold, legend.loyalty.milestone.title, legend.loyalty.celebrated], [1000, 'Cliente legendario', true]);
  assert.deepEqual(database.recognitions.map((row) => row.threshold), [500, 1000], 'solo se registra el hito más alto, no los inferiores');
});

test('caso 6: alcanza un nuevo hito después de una compra pagada → nueva celebración', async () => {
  const database = fakeDatabase();
  const customer = database.seed({ nombre: 'Casi', apellido: 'Mil', dni: '10000999', birthDate: NOT_BIRTHDAY, purchases: 999 });
  const service = serviceFor(database);
  const before = await identify(service, '10000999');
  assert.deepEqual([before.loyalty.milestone.threshold, before.loyalty.celebrated], [500, true]);
  const repeat = await identify(service, '10000999');
  assert.equal(repeat.loyalty.celebrated, false, 'mismo hito: no se repite');

  database.purchases.set(customer.id, 1000); // venta pagada número 1000
  const after = await identify(service, '10000999');
  assert.deepEqual([after.loyalty.milestone.threshold, after.loyalty.milestone.title, after.loyalty.celebrated], [1000, 'Cliente legendario', true]);
  assert.equal(after.loyalty.nextMilestone.remaining, 500);
});

test('caso 7: consultas repetidas y simultáneas del mismo DNI celebran una sola vez', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Christian Demo', apellido: 'Alvarado', dni: '79898999', birthDate: NOT_BIRTHDAY, purchases: 636 });
  const service = serviceFor(database);
  const results = await Promise.all(Array.from({ length: 6 }, () => identify(service, '79898999')));
  assert.equal(results.filter((result) => result.loyalty.celebrated).length, 1);
  assert.ok(results.every((result) => result.loyalty.recognized && result.loyalty.purchases === 636));
  const later = await identify(service, '79898999');
  assert.deepEqual([later.loyalty.celebrated, later.loyalty.recognized], [false, true]);
  assert.equal(database.recognitions.length, 1);
  assert.equal(database.purchases.get(1), 636, 'el contador histórico no se modifica');
});

test('ajuste DEMO: 93 reales + 406 DEMO = 499; la compra real siguiente celebra el hito 500 una sola vez', async () => {
  const database = fakeDatabase();
  const customer = database.seed({ nombre: 'Con', apellido: 'Ajuste', dni: '10000093', birthDate: NOT_BIRTHDAY, purchases: 93 });
  database.adjustments.set(customer.id, 406);
  const service = serviceFor(database);
  const before = (await identify(service, '10000093')).loyalty;
  assert.deepEqual([before.purchases, before.registeredPurchases, before.demoAdjustment, before.celebrated, before.nextMilestone.remaining], [499, 93, 406, false, 1]);
  database.purchases.set(customer.id, 94);
  const results = await Promise.all([1, 2, 3].map(() => identify(service, '10000093')));
  assert.equal(results.filter((result) => result.loyalty.celebrated).length, 1);
  assert.deepEqual([results[0].loyalty.purchases, results[0].loyalty.registeredPurchases, results[0].loyalty.demoAdjustment], [500, 94, 406]);
  assert.equal((await identify(service, '10000093')).loyalty.celebrated, false);
  assert.deepEqual(database.recognitions, [{ customerId: customer.id, threshold: 500, count: 500 }]);
});

test('un hito inferior nunca se celebra después de uno superior (p. ej. tras anular ventas)', async () => {
  const database = fakeDatabase();
  const customer = database.seed({ nombre: 'Baja', apellido: 'Ventas', dni: '10001001', birthDate: NOT_BIRTHDAY, purchases: 1001 });
  const service = serviceFor(database);
  assert.equal((await identify(service, '10001001')).loyalty.celebrated, true);
  database.purchases.set(customer.id, 980);
  const after = await identify(service, '10001001');
  assert.deepEqual([after.loyalty.milestone.threshold, after.loyalty.celebrated, after.loyalty.recognized], [500, false, true]);
});

test('sin la migración 012 se informa el hito pero no se celebra, y la identificación continúa', async () => {
  const database = fakeDatabase({ loyaltyTable: false });
  database.seed({ nombre: 'Christian Demo', apellido: 'Alvarado', dni: '79898999', birthDate: NOT_BIRTHDAY, purchases: 636 });
  const result = await identify(serviceFor(database), '79898999');
  assert.equal(result.status, 'IDENTIFIED');
  assert.deepEqual([result.loyalty.milestone.threshold, result.loyalty.celebrated, result.loyalty.recognitionUnavailable], [500, false, true]);
});

test('un fallo al contar compras no bloquea la identificación ni el cumpleaños', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Ana', apellido: 'Cumple', dni: '10000004', birthDate: BIRTHDAY_TODAY, purchases: 10 });
  const failing = new LoyaltyMilestoneService({ runTransaction: async () => { throw Object.assign(new Error('down'), { code: 'ECONNRESET' }); } });
  const service = new BirthdayService({ runTransaction: database.runTransaction, now: NOW, logger: { warn() {} }, loyalty: failing });
  const result = await identify(service, '10000004');
  assert.deepEqual([result.status, result.birthday, result.celebrated, result.loyalty], ['IDENTIFIED', true, true, null]);
});
