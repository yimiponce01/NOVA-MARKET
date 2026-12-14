import crypto from 'node:crypto';
import { addDays, businessDayStartUtc, isBusinessDate } from '../../src/utils/business-time.js';

/**
 * Plan determinista de datos DEMO para el análisis comercial.
 *
 * No toca la base de datos: con la misma semilla y la misma fecha final
 * produce exactamente los mismos clientes, ventas, pagos, turnos y movimientos.
 * Todo lo generado es ficticio y se marca con el lote DEMO al insertarse.
 */
export const DEMO_START = '2025-01-01';
// 499 compras en 2026 (contador 499/500) y un historial previo en 2025 (el contador anual se reinicia cada año).
export const CHRISTIAN = Object.freeze({ nombre: 'Christian Demo', apellido: 'Alvarado', dni: '79898999', purchases2026: 499, purchases2025: 137 });
export const MIN_TOTAL_CENTS = 500;
export const MAX_TOTAL_CENTS = 100000;

/** Compras totales (2025-2026) de los otros 49 clientes DEMO: variadas, no uniformes; mínimo 2 para cubrir ambos años. */
export const OTHER_PURCHASE_COUNTS = Object.freeze([
  308, 262, 215, 200, 177, 151, 134, 120, 104, 100, 93, 87, 80, 74, 69, 61, 57, 50, 48, 44,
  40, 37, 33, 30, 28, 26, 24, 22, 20, 19, 17, 15, 14, 12, 11, 10, 10, 9, 8, 7,
  6, 6, 5, 4, 3, 3, 2, 2, 2,
]);

const FIRST_NAMES = ['María', 'José', 'Rosa', 'Luis', 'Carmen', 'Jorge', 'Ana', 'Carlos', 'Lucía', 'Miguel', 'Elena', 'Pedro',
  'Sofía', 'Juan', 'Patricia', 'Diego', 'Isabel', 'Raúl', 'Gabriela', 'Fernando', 'Valeria', 'Andrés', 'Teresa', 'Víctor', 'Daniela'];
const SURNAMES = ['Quispe', 'Flores', 'Huamán', 'Mamani', 'Rojas', 'Castillo', 'Vargas', 'Chávez', 'Ramos', 'Torres', 'Mendoza',
  'Gutiérrez', 'Paredes', 'Salazar', 'Cárdenas', 'Ríos', 'Medina', 'Aguilar', 'Campos', 'Vega', 'Ccori', 'Pariona', 'Huanca', 'Soto'];

/** Catálogo DEMO: [código, nombre, categoría, precio, stock mínimo, vida útil en días (null = no perecible), lote de reposición, popularidad]. */
export const DEMO_PRODUCTS = Object.freeze([
  ['DEMO-AN-01', 'Arroz superior 5 kg', 'Abarrotes', 24.90, 10, null, 40, 9],
  ['DEMO-AN-02', 'Azúcar rubia 1 kg', 'Abarrotes', 4.60, 20, null, 80, 10],
  ['DEMO-AN-03', 'Aceite vegetal 1 L', 'Abarrotes', 9.80, 15, null, 60, 8],
  ['DEMO-AN-04', 'Fideos spaghetti 500 g', 'Abarrotes', 3.40, 25, null, 100, 9],
  ['DEMO-AN-05', 'Atún en lata 170 g', 'Abarrotes', 6.50, 20, 720, 80, 7],
  ['DEMO-AN-06', 'Menestras pack 5 kg', 'Abarrotes', 38.50, 5, null, 20, 3],
  ['DEMO-AN-07', 'Arroz saco 50 kg', 'Abarrotes', 229.00, 2, null, 8, 1],
  ['DEMO-AN-08', 'Aceite caja x12 L', 'Abarrotes', 112.00, 2, null, 8, 1],
  ['DEMO-AN-09', 'Leche evaporada 400 g', 'Lácteos', 3.90, 30, 180, 120, 10],
  ['DEMO-AN-10', 'Yogurt fresa 1 L', 'Lácteos', 7.80, 12, 30, 40, 6],
  ['DEMO-AN-11', 'Queso fresco 500 g', 'Lácteos', 14.50, 8, 20, 25, 4],
  ['DEMO-AN-12', 'Mantequilla 200 g', 'Lácteos', 8.90, 8, 90, 30, 4],
  ['DEMO-AN-13', 'Leche caja x24', 'Lácteos', 89.00, 2, 180, 10, 1],
  ['DEMO-AN-14', 'Agua mineral 625 ml', 'Bebidas', 1.80, 40, 365, 150, 10],
  ['DEMO-AN-15', 'Gaseosa 1.5 L', 'Bebidas', 5.90, 25, 180, 90, 9],
  ['DEMO-AN-16', 'Jugo néctar 1 L', 'Bebidas', 4.70, 15, 120, 60, 6],
  ['DEMO-AN-17', 'Cerveza six pack', 'Bebidas', 27.90, 6, 180, 25, 4],
  ['DEMO-AN-18', 'Gaseosa paquete x12', 'Bebidas', 62.00, 3, 180, 12, 2],
  ['DEMO-AN-19', 'Galletas soda 6 un', 'Snacks', 2.20, 30, 120, 120, 9],
  ['DEMO-AN-20', 'Papitas 180 g', 'Snacks', 6.90, 15, 90, 60, 7],
  ['DEMO-AN-21', 'Chocolate 100 g', 'Snacks', 5.50, 15, 240, 60, 6],
  ['DEMO-AN-22', 'Maní salado 250 g', 'Snacks', 7.20, 10, 180, 40, 4],
  ['DEMO-AN-23', 'Canasta navideña', 'Snacks', 159.90, 1, 240, 6, 1],
].map(([code, name, category, price, minimumStock, shelfLifeDays, reorderLot, popularity]) => Object.freeze({
  code, name: `DEMO | ${name}`, category, priceCents: Math.round(price * 100), minimumStock, shelfLifeDays, reorderLot, popularity,
})));

const WEEKDAY_BASE = [3, 4, 4, 5, 5, 7, 8]; // domingo..sábado, ventas anónimas 2025
const MONTH_FACTOR = [0.8, 0.7, 0.9, 0.95, 1, 0.95, 1.1, 1.05, 0.95, 1, 1.15, 1.5];
const HOUR_WEIGHTS = [[8, 2], [9, 3], [10, 4], [11, 5], [12, 7], [13, 7], [14, 4], [15, 3], [16, 3], [17, 5], [18, 7], [19, 7], [20, 4]];
const PAYMENT_WEIGHTS = [['EFECTIVO', 50], ['YAPE', 25], ['TARJETA', 15], ['PLIN', 10]];
/** Cierres irregulares (días sin ventas) para que el análisis muestre periodos vacíos. */
const CLOSED_RANGES = [['2025-02-10', '2025-02-19'], ['2025-05-01', '2025-05-01'], ['2025-07-28', '2025-07-29'], ['2026-01-01', '2026-01-01'], ['2026-06-08', '2026-06-12']];

function seededRandom(seed) {
  let state = crypto.createHash('sha256').update(String(seed)).digest().readUInt32LE(0) || 1;
  // mulberry32
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted(random, entries) {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return entries.at(-1)[0];
}

const isClosed = (date) => CLOSED_RANGES.some(([from, to]) => date >= from && date <= to);
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

function daysBetweenInclusive(from, to) {
  const days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** Instante UTC sin zona (TIMESTAMP) para una hora local de Lima del día. */
function limaTimestamp(date, hour, minute, second = 0) {
  const start = new Date(`${businessDayStartUtc(date).replace(' ', 'T')}Z`);
  const at = new Date(start.getTime() + ((hour * 60 + minute) * 60 + second) * 1000);
  return at.toISOString().replace('T', ' ').slice(0, 19);
}

function buildCustomers(random) {
  const customers = [{ key: 'C00', nombre: CHRISTIAN.nombre, apellido: CHRISTIAN.apellido, dni: CHRISTIAN.dni, purchases: CHRISTIAN.purchases2025 + CHRISTIAN.purchases2026, fixedYears: { 2025: CHRISTIAN.purchases2025, 2026: CHRISTIAN.purchases2026 } }];
  const usedDni = new Set([CHRISTIAN.dni]);
  const usedNames = new Set();
  OTHER_PURCHASE_COUNTS.forEach((purchases, index) => {
    let dni;
    do { dni = String(70_000_000 + Math.floor(random() * 9_999_999)).padStart(8, '0'); } while (usedDni.has(dni));
    usedDni.add(dni);
    let name;
    do {
      name = [FIRST_NAMES[Math.floor(random() * FIRST_NAMES.length)], SURNAMES[Math.floor(random() * SURNAMES.length)], SURNAMES[Math.floor(random() * SURNAMES.length)]];
    } while (usedNames.has(name.join('|')) || name[1] === name[2]);
    usedNames.add(name.join('|'));
    customers.push({ key: `C${String(index + 1).padStart(2, '0')}`, nombre: `${name[0]} Demo`, apellido: `${name[1]} ${name[2]}`, dni, purchases, fixedYears: null });
  });
  for (const customer of customers) {
    const year = 1958 + Math.floor(random() * 48);
    const birth = addDays(`${year}-01-01`, Math.floor(random() * 365));
    customer.birthDate = birth;
  }
  return customers;
}

/** Cesta con total entre S/ 5 y S/ 1 000 (céntimos), líneas con productos distintos. */
function buildBasket(random, products, date) {
  const month = Number(date.slice(5, 7));
  let target = Math.round(Math.exp(Math.log(3800) + 0.95 * (random() + random() + random() - 1.5) * 1.6));
  // ~3 % de compras mayoristas (S/ 300 a S/ 1 000).
  if (random() < 0.03) target = 30000 + Math.floor(random() * 70000);
  target = Math.min(MAX_TOTAL_CENTS, Math.max(MIN_TOTAL_CENTS, target));
  const lines = new Map();
  let total = 0;
  const weightsFor = (remaining) => products
    .filter((product) => !lines.has(product.code) && (product.code !== 'DEMO-AN-23' || month === 12))
    .map((product) => {
      const fits = product.priceCents <= remaining * 1.2 ? 1 : 0.05;
      const large = remaining > 15000 && product.priceCents > 5000 ? 6 : 1;
      return [product, product.popularity * fits * large];
    })
    .filter(([, weight]) => weight > 0);
  while (total < target && lines.size < 6) {
    const candidates = weightsFor(target - total);
    if (!candidates.length) break;
    const product = pickWeighted(random, candidates);
    const maxQuantity = product.priceCents < 1000 ? 6 : product.priceCents < 5000 ? 3 : 2;
    const quantity = Math.max(1, Math.min(maxQuantity, Math.floor((target - total) / product.priceCents) || 1));
    lines.set(product.code, { product, quantity });
    total += product.priceCents * quantity;
  }
  // Ajustes a los límites: nunca más de S/ 1 000 ni menos de S/ 5.
  const entries = () => [...lines.values()];
  while (total > MAX_TOTAL_CENTS) {
    const line = entries().sort((a, b) => b.product.priceCents - a.product.priceCents)[0];
    if (line.quantity > 1) { line.quantity -= 1; total -= line.product.priceCents; } else if (lines.size > 1) { lines.delete(line.product.code); total -= line.product.priceCents; } else break;
  }
  while (total < MIN_TOTAL_CENTS) {
    const cheapest = [...products].filter((product) => product.priceCents < 1000).sort((a, b) => a.priceCents - b.priceCents)[0];
    const line = lines.get(cheapest.code) || { product: cheapest, quantity: 0 };
    line.quantity += 1;
    lines.set(cheapest.code, line);
    total += cheapest.priceCents;
  }
  const items = entries().map(({ product, quantity }) => ({ code: product.code, quantity, unitCents: product.priceCents, subtotalCents: product.priceCents * quantity }));
  return { items, totalCents: items.reduce((sum, item) => sum + item.subtotalCents, 0) };
}

function paymentFor(random, totalCents) {
  const method = pickWeighted(random, PAYMENT_WEIGHTS);
  let receivedCents = null;
  if (method === 'EFECTIVO') {
    // Pago exacto o redondeado al siguiente billete/moneda (S/ 5, 10, 50 o 100).
    const step = [500, 1000, 5000, 10000][Math.floor(random() * 4)];
    receivedCents = random() < 0.25 ? totalCents : Math.ceil(totalCents / step) * step;
  }
  return { method, amountCents: totalCents, receivedCents };
}

/**
 * Construye el plan completo.
 * @param {{ seed: string, until: string }} options until: último día comercial con ventas DEMO (incluido).
 */
export function buildDemoPlan({ seed, until }) {
  if (!isBusinessDate(until)) throw new Error('until debe ser una fecha AAAA-MM-DD.');
  if (until < '2026-06-30') throw new Error('until debe ser 2026-06-30 o posterior para repartir 499 compras de 2026 de forma realista.');
  const random = seededRandom(`${seed}|${until}`);
  const products = DEMO_PRODUCTS;
  const customers = buildCustomers(random);
  const openDays = daysBetweenInclusive(DEMO_START, until).filter((day) => !isClosed(day));
  const openDays2026 = openDays.filter((day) => day >= '2026-01-01');

  // 1) Fechas de compra de clientes: los 50 compran en 2025 y en 2026 (historial de dos años).
  const openDays2025 = openDays.filter((day) => day < '2026-01-01');
  const pick = (pool) => pool[Math.floor(random() * pool.length)];
  const salesDraft = [];
  for (const customer of customers) {
    if (customer.fixedYears) {
      for (const [year, count] of Object.entries(customer.fixedYears)) {
        const pool = year === '2025' ? openDays2025 : openDays2026;
        for (let n = 0; n < count; n += 1) salesDraft.push({ date: pick(pool), customerKey: customer.key });
      }
      continue;
    }
    // Cada cliente empieza a comprar en un momento distinto de 2025 (altas escalonadas).
    const startIndex = Math.floor(random() * openDays2025.length * 0.85);
    const pool = openDays.slice(startIndex);
    const first2025 = openDays2025.slice(startIndex);
    salesDraft.push({ date: pick(first2025), customerKey: customer.key });
    salesDraft.push({ date: pick(openDays2026), customerKey: customer.key });
    for (let n = 2; n < customer.purchases; n += 1) salesDraft.push({ date: pick(pool), customerKey: customer.key });
  }
  // 2) Ventas anónimas irregulares en 2025.
  for (const day of openDays.filter((date) => date < '2026-01-01')) {
    const base = WEEKDAY_BASE[weekday(day)] * MONTH_FACTOR[Number(day.slice(5, 7)) - 1];
    const count = Math.max(0, Math.round(base * (0.45 + random() * 1.1)));
    for (let n = 0; n < count; n += 1) salesDraft.push({ date: day, customerKey: null });
  }

  // 3) Hora, cesta y pago; orden cronológico.
  const sales = salesDraft.map((draft) => {
    const hour = pickWeighted(random, HOUR_WEIGHTS);
    const minute = Math.floor(random() * 60);
    const second = Math.floor(random() * 60);
    const basket = buildBasket(random, products, draft.date);
    return { ...draft, at: limaTimestamp(draft.date, hour, minute, second), ...basket, payment: paymentFor(random, basket.totalCents) };
  }).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  // 4) Inventario: reposiciones antes de quedarse sin stock, salidas por venta.
  const stock = new Map(products.map((product) => [product.code, 0]));
  const restocks = [];
  const restockOf = new Map();
  for (const sale of sales) {
    for (const item of sale.items) {
      const product = products.find((candidate) => candidate.code === item.code);
      if (stock.get(item.code) < item.quantity) {
        const size = Math.max(item.quantity, Math.round(product.reorderLot * (0.7 + random() * 0.8)));
        const key = `${sale.date}|${item.code}`;
        const existing = restockOf.get(key);
        if (existing) existing.quantity += size;
        else {
          const restock = { date: sale.date, at: limaTimestamp(sale.date, 7, 30), code: item.code, quantity: size };
          restocks.push(restock);
          restockOf.set(key, restock);
        }
        stock.set(item.code, stock.get(item.code) + size);
      }
      stock.set(item.code, stock.get(item.code) - item.quantity);
    }
  }
  // Stock final variado para el análisis de demanda: algunos productos en riesgo, otros con exceso.
  const finalDay = until;
  products.forEach((product, index) => {
    if (index % 5 === 0) {
      const extra = product.reorderLot * (2 + Math.floor(random() * 3));
      restocks.push({ date: finalDay, at: limaTimestamp(finalDay, 21, 30), code: product.code, quantity: extra });
      stock.set(product.code, stock.get(product.code) + extra);
    }
  });

  // 5) Lotes vigentes para perecibles (última reposición de cada uno).
  const lots = [];
  for (const product of products.filter((candidate) => candidate.shelfLifeDays)) {
    const last = restocks.filter((restock) => restock.code === product.code).at(-1);
    if (!last || stock.get(product.code) <= 0) continue;
    const expiresOn = addDays(last.date, product.shelfLifeDays);
    lots.push({ code: product.code, number: `DM-${product.code.slice(-2)}-${last.date.replaceAll('-', '')}`, receivedOn: last.date, expiresOn, quantity: Math.min(stock.get(product.code), last.quantity) });
  }

  // 6) Turnos: uno por día con ventas, de 07:55 a 21:10 (hora de Lima); cuadran con el efectivo.
  const byDay = new Map();
  for (const sale of sales) {
    const entry = byDay.get(sale.date) || { date: sale.date, cashCents: 0, sales: 0 };
    entry.sales += 1;
    if (sale.payment.method === 'EFECTIVO') entry.cashCents += sale.payment.amountCents;
    byDay.set(sale.date, entry);
  }
  const shifts = [...byDay.values()].map((entry) => {
    const initialCents = 20000;
    const expectedCents = initialCents + entry.cashCents;
    const differenceCents = random() < 0.04 ? -Math.ceil(random() * 300) : 0;
    return {
      date: entry.date,
      openedAt: limaTimestamp(entry.date, 7, 55),
      closedAt: limaTimestamp(entry.date, 21, 10),
      initialCents,
      expectedCents,
      countedCents: expectedCents + differenceCents,
      differenceCents,
      observation: differenceCents ? 'DEMO: faltante de prueba en el arqueo' : 'DEMO: cierre generado',
      sales: entry.sales,
    };
  });

  return {
    seed,
    until,
    start: DEMO_START,
    products,
    customers,
    sales,
    restocks,
    lots,
    shifts,
    finalStock: Object.fromEntries(stock),
    summary: summarizePlan({ customers, sales, restocks, lots, shifts }),
  };
}

export function summarizePlan({ customers, sales, restocks, lots, shifts }) {
  const totals = sales.map((sale) => sale.totalCents);
  const christian = sales.filter((sale) => sale.customerKey === 'C00');
  return {
    customers: customers.length,
    sales: sales.length,
    sales2025: sales.filter((sale) => sale.date < '2026-01-01').length,
    sales2026: sales.filter((sale) => sale.date >= '2026-01-01').length,
    anonymousSales: sales.filter((sale) => !sale.customerKey).length,
    customerSales: sales.filter((sale) => sale.customerKey).length,
    christian2026: christian.filter((sale) => sale.date >= '2026-01-01' && sale.date <= '2026-12-31').length,
    christian2025: christian.filter((sale) => sale.date >= '2025-01-01' && sale.date <= '2025-12-31').length,
    christianOutside2025And2026: christian.filter((sale) => sale.date < '2025-01-01' || sale.date > '2026-12-31').length,
    customersWithBothYears: customers.filter((customer) => {
      const own = sales.filter((sale) => sale.customerKey === customer.key);
      return own.some((sale) => sale.date < '2026-01-01') && own.some((sale) => sale.date >= '2026-01-01');
    }).length,
    lines: sales.reduce((sum, sale) => sum + sale.items.length, 0),
    revenue: totals.reduce((sum, cents) => sum + cents, 0) / 100,
    minTotal: Math.min(...totals) / 100,
    maxTotal: Math.max(...totals) / 100,
    restocks: restocks.length,
    lots: lots.length,
    shifts: shifts.length,
    firstSale: sales[0]?.date || null,
    lastSale: sales.at(-1)?.date || null,
  };
}
