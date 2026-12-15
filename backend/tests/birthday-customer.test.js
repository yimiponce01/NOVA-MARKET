import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BirthdayService, customerNamesFrom, isBirthday, localDateInLima, normalizeDate,
} from '../src/services/birthday.service.js';
import {
  classifyScrallError, createRateLimiter, describeScrallRejection, lookupScrall, normalizeScrallDate, parseScrallCustomer, ScrallError,
} from '../src/services/scrall.service.js';

const NOW = () => new Date('2026-12-13T17:00:00Z'); // 2026-12-13 12:00 en Lima
const reniec = (dni = '12345678', birthDate = '2000-02-29', overrides = {}) => ({
  message: 'found data',
  result: { nuDni: dni, preNombres: 'ANA MARIA', apePaterno: 'PEREZ', apeMaterno: 'LOPEZ', feNacimiento: birthDate, ...overrides },
});
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const scrallOptions = (fetchImpl, extra = {}) => ({ apiKey: 'fake-test-key', fetchImpl, limiter: createRateLimiter(), ...extra });

/**
 * Doble de PostgreSQL en memoria. Cada consulta cede el turno (setImmediate)
 * antes de ejecutarse para que las solicitudes concurrentes se intercalen de
 * verdad; las operaciones con ON CONFLICT se aplican de forma atómica como en
 * PostgreSQL con su restricción UNIQUE.
 */
function fakeDatabase({ failGreeting = false, loyaltyTable = true } = {}) {
  const customers = new Map();
  const greetings = new Set();
  // Fidelidad: compras pagadas por id de cliente y hitos ya registrados (reconocimiento_fidelidad).
  const purchases = new Map();
  const recognitions = [];
  const statements = [];
  let nextId = 1;
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const db = {
    async query(sql, params) {
      statements.push(sql);
      await tick();
      if (/^\s*SELECT[\s\S]+FROM public\.cliente WHERE dni = \$1/i.test(sql)) {
        assert.match(sql, /to_char\(fecha_nacimiento, 'YYYY-MM-DD'\)/);
        const row = customers.get(params[0]);
        return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO public.cliente')) {
        assert.match(sql, /ON CONFLICT \(dni\) DO UPDATE/);
        const [nombre, apellido, dni, birthDate] = params;
        const current = customers.get(dni);
        if (current) {
          current.apellido = current.apellido ? current.apellido : apellido;
          current.birthDate ??= birthDate;
          current.verified = true;
        } else {
          customers.set(dni, { id: nextId++, nombre, apellido, dni, birthDate, verified: true });
        }
        return { rows: [{ ...customers.get(dni) }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO public.felicitacion_cumpleanos')) {
        if (failGreeting) throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
        const key = `${params[0]}:${params[1]}`;
        if (greetings.has(key)) return { rows: [], rowCount: 0 };
        greetings.add(key);
        return { rows: [{ id_felicitacion: greetings.size }], rowCount: 1 };
      }
      if (sql.includes('FROM public.ajuste_compras_demo')) return { rows: [{ adjustment: 0 }], rowCount: 1 };
      if (/count\(\*\)::int AS purchases FROM public\.venta/.test(sql)) {
        assert.match(sql, /estado = 'PAGADA'/);
        return { rows: [{ purchases: purchases.get(params[0]) || 0 }], rowCount: 1 };
      }
      if (sql.includes('public.reconocimiento_fidelidad') && !loyaltyTable) {
        throw Object.assign(new Error('relation "public.reconocimiento_fidelidad" does not exist'), { code: '42P01' });
      }
      if (sql.includes('INSERT INTO public.reconocimiento_fidelidad')) {
        assert.match(sql, /ON CONFLICT \(id_cliente, hito\) DO NOTHING/);
        const [customerId, threshold, count] = params;
        if (recognitions.some((row) => row.customerId === customerId && row.threshold >= threshold)) return { rows: [], rowCount: 0 };
        recognitions.push({ customerId, threshold, count });
        return { rows: [{ id_reconocimiento: recognitions.length }], rowCount: 1 };
      }
      if (sql.includes('max(hito)::int AS hito FROM public.reconocimiento_fidelidad')) {
        const values = recognitions.filter((row) => row.customerId === params[0]).map((row) => row.threshold);
        return { rows: [{ hito: values.length ? Math.max(...values) : null }], rowCount: 1 };
      }
      throw new Error(`Unexpected SQL ${sql}`);
    },
  };
  return {
    customers, greetings, statements, purchases, recognitions,
    seed(row) { const stored = { id: nextId++, ...row }; customers.set(row.dni, stored); return stored; },
    runTransaction: async (work) => work(db),
  };
}

const silentLogger = { warn() {} };
const serviceFor = (database) => new BirthdayService({ runTransaction: database.runTransaction, now: NOW, logger: silentLogger });
const countingLookup = (result) => {
  const lookup = async (dni) => { lookup.calls.push(dni); return typeof result === 'function' ? result(dni) : result; };
  lookup.calls = [];
  return lookup;
};
const scrallData = (dni, birthDate = '1990-12-13', extra = {}) => ({
  dni, name: 'ANA MARIA PEREZ LOPEZ', nombres: 'ANA MARIA', apellidoPaterno: 'PEREZ', apellidoMaterno: 'LOPEZ', birthDate, ...extra,
});

// ---------------------------------------------------------------- fechas

test('cumpleaños compara día y mes sin año y usa la fecha local de Lima', () => {
  assert.equal(isBirthday('1990-12-13', '2026-12-13'), true);
  assert.equal(isBirthday('1990-12-12', '2026-12-13'), false);
  assert.equal(isBirthday(null, '2026-12-13'), false);
  assert.equal(isBirthday('no-es-fecha', '2026-12-13'), false);
  // 04:30 UTC del 13 todavía es 12 de diciembre en Lima (UTC-5).
  assert.equal(localDateInLima(new Date('2026-12-13T04:30:00Z')), '2026-12-12');
  assert.equal(localDateInLima(new Date('2026-12-13T05:00:00Z')), '2026-12-13');
});

test('29 de febrero: solo coincide con un 29 de febrero real (regla aprobada)', () => {
  assert.equal(isBirthday('2000-02-29', '2028-02-29'), true);
  assert.equal(isBirthday('2000-02-29', '2027-02-28'), false);
  assert.equal(isBirthday('2000-02-29', '2027-03-01'), false);
  assert.equal(isBirthday('2000-02-29', '2026-02-29'), false, 'fecha local inexistente');
});

test('DATE de PostgreSQL como Date no se desplaza de día', () => {
  // pg construye DATE como medianoche local; se leen componentes locales.
  assert.equal(normalizeDate(new Date(2000, 11, 13)), '2000-12-13');
  assert.equal(isBirthday(new Date(2000, 11, 13), '2026-12-13'), true);
  assert.equal(normalizeDate('2000-12-13'), '2000-12-13');
  assert.equal(normalizeDate('1990-02-30'), null);
  assert.equal(normalizeDate(new Date(Number.NaN)), null);
});

test('nombre y apellido se construyen desde los campos separados, con uno o dos apellidos', () => {
  assert.deepEqual(customerNamesFrom(scrallData('12345678')), { nombre: 'ANA MARIA', apellido: 'PEREZ LOPEZ' });
  assert.deepEqual(customerNamesFrom({ nombres: 'JOHN', apellidoPaterno: 'SMITH', apellidoMaterno: '' }), { nombre: 'JOHN', apellido: 'SMITH' });
  assert.deepEqual(customerNamesFrom({ nombres: 'LUZ', apellidoPaterno: '', apellidoMaterno: 'QUISPE' }), { nombre: 'LUZ', apellido: 'QUISPE' });
  assert.equal(customerNamesFrom({ name: 'ANA MARIA PEREZ LOPEZ' }), null, 'sin campos separados no se adivina');
  assert.equal(customerNamesFrom({ nombres: 'ANA', apellidoPaterno: 'X'.repeat(61) }), null, 'apellido supera VARCHAR(60)');
});

// ---------------------------------------------------------------- Scrall

test('valida la respuesta RENIEC: DNI distinto, campos incompletos, fecha inválida y un solo apellido', () => {
  assert.equal(parseScrallCustomer(reniec(), '12345678').name, 'ANA MARIA PEREZ LOPEZ');
  assert.equal(parseScrallCustomer(reniec('87654321'), '12345678'), null);
  assert.equal(parseScrallCustomer({ message: 'found data', result: { nuDni: '12345678' } }, '12345678'), null);
  assert.equal(parseScrallCustomer(reniec('12345678', '1990-02-30'), '12345678'), null);
  assert.equal(parseScrallCustomer(reniec('12345678', '1990-01-01', { nuDni: 12345678 }), '12345678'), null, 'DNI numérico');
  const single = parseScrallCustomer(reniec('12345678', '1990-01-01', { apeMaterno: '' }), '12345678');
  assert.deepEqual([single.name, single.apellidoMaterno], ['ANA MARIA PEREZ', '']);
  assert.equal(parseScrallCustomer(reniec('12345678', '1990-01-01', { apeMaterno: null, apePaterno: ' ' }), '12345678'), null);
});

test('consulta Scrall por POST con autenticación Basic sin codificar, timeout y not found', async () => {
  let call;
  const found = await lookupScrall('12345678', scrallOptions(async (url, options) => { call = { url, options }; return json(reniec()); }));
  assert.equal(found.birthDate, '2000-02-29');
  assert.equal(call.url, 'https://api.scrall.net/v1/reniec/basico');
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.headers.Authorization, 'Basic fake-test-key');
  assert.equal(call.options.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(call.options.body), { dni: '12345678' });
  assert.ok(call.options.signal instanceof AbortSignal, 'la petición lleva una señal de timeout');

  assert.equal(await lookupScrall('12345679', scrallOptions(async () => json({ message: 'not found data' }))), null);

  // Timeout real: el fetch respeta la señal y se aborta.
  const hanging = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  await assert.rejects(lookupScrall('12345678', scrallOptions(hanging, { timeoutMs: 20 })), { code: 'SCRALL_UNAVAILABLE', technicalCode: 'SCRALL_TIMEOUT' });
});

test('timeout mientras se lee el cuerpo se informa como timeout, no como datos incompletos', async () => {
  const slowBody = (_url, { signal }) => Promise.resolve({
    ok: true, status: 200,
    text: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  });
  await assert.rejects(lookupScrall('12345678', scrallOptions(slowBody, { timeoutMs: 20 })), { code: 'SCRALL_UNAVAILABLE', technicalCode: 'SCRALL_TIMEOUT' });
});

test('HTTP 401, 403, 429 y 500 tienen códigos y mensajes propios', async () => {
  const cases = [
    [401, 'SCRALL_HTTP_ERROR', 'SCRALL_AUTH_ERROR', /configuración de Scrall/],
    [403, 'SCRALL_HTTP_ERROR', 'SCRALL_AUTH_ERROR', /permiso/],
    [429, 'SCRALL_RATE_LIMITED', 'SCRALL_PROVIDER_RATE_LIMIT', /límite/],
    [500, 'SCRALL_HTTP_ERROR', 'SCRALL_HTTP_ERROR', /no pudo completar/],
  ];
  for (const [status, code, technicalCode, message] of cases) {
    await assert.rejects(lookupScrall('12345678', scrallOptions(async () => json({ message: 'x' }, status))), (error) => {
      assert.ok(error instanceof ScrallError);
      assert.deepEqual([error.code, error.technicalCode], [code, technicalCode]);
      assert.match(error.message, message);
      assert.match(error.message, /continuar la venta/);
      return true;
    });
  }
  // Errores de negocio con HTTP 200 (sin créditos, clave desactivada).
  await assert.rejects(lookupScrall('12345678', scrallOptions(async () => json({ message: 'key deactivated' }))), { code: 'SCRALL_UNAVAILABLE' });
  await assert.rejects(lookupScrall('12345678', scrallOptions(async () => json({ message: 'found data', result: { nuDni: '12345678' } }))), { code: 'SCRALL_INCOMPLETE' });
  await assert.rejects(lookupScrall('12345678', scrallOptions(async () => new Response('<html>', { status: 200 }))), { code: 'SCRALL_UNAVAILABLE' });
});

test('sin clave, con DNI inválido o con el límite agotado no se llama a Scrall', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return json(reniec()); };
  await assert.rejects(lookupScrall('12345678', { fetchImpl, apiKey: '', limiter: createRateLimiter() }), { code: 'SCRALL_NOT_CONFIGURED' });
  await assert.rejects(lookupScrall('1234', scrallOptions(fetchImpl)), { code: 'SCRALL_INVALID_DNI' });
  assert.equal(calls, 0);

  const limiter = createRateLimiter({ windowMs: 10_000, max: 2 });
  let clock = 0;
  const options = scrallOptions(fetchImpl, { limiter, now: () => clock });
  await lookupScrall('12345678', options);
  await lookupScrall('12345678', options);
  await assert.rejects(lookupScrall('12345678', options), { code: 'SCRALL_RATE_LIMITED' });
  assert.equal(calls, 2);
  clock = 10_000; // la ventana se libera
  await lookupScrall('12345678', options);
  assert.equal(calls, 3);
});

test('con maxWaitMs, la consulta espera su turno en Scrall en vez de fallar y nunca supera 2 cada 10 s', async () => {
  const limiter = createRateLimiter({ windowMs: 10_000, max: 2 });
  let clock = 0;
  const sentAt = [];
  const waits = [];
  const options = scrallOptions(async () => { sentAt.push(clock); return json(reniec()); }, {
    limiter, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; }, maxWaitMs: 20_000,
  });
  for (let index = 0; index < 5; index += 1) assert.equal((await lookupScrall('12345678', options)).dni, '12345678');
  assert.deepEqual(sentAt, [0, 0, 10_000, 10_000, 20_000]);
  assert.deepEqual(waits, [10_000, 10_000]);
  await lookupScrall('12345678', options);
  await assert.rejects(lookupScrall('12345678', { ...options, maxWaitMs: 5_000 }), (error) => error.code === 'SCRALL_RATE_LIMITED' && !/límite temporal/i.test(error.message));
});

test('el limitador no consume cupo cuando la petición no llegó a Scrall (DNS/conexión)', async () => {
  const limiter = createRateLimiter({ max: 2 });
  const refused = async () => { throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }); };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await assert.rejects(lookupScrall('12345678', scrallOptions(refused, { limiter, now: () => 1 })), { technicalCode: 'SCRALL_CONNECTION_ERROR' });
  }
  assert.equal(limiter.size, 0);
  // Un timeout sí pudo llegar a Scrall: conserva el cupo.
  await assert.rejects(lookupScrall('12345678', scrallOptions(async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }, { limiter, now: () => 1 })));
  assert.equal(limiter.size, 1);
});

test('Scrall clasifica fallos de red sin exponer detalles técnicos ni mensajes originales', async () => {
  const cases = [
    [{ name: 'TimeoutError' }, 'SCRALL_TIMEOUT'],
    [{ code: 'ENOTFOUND' }, 'SCRALL_DNS_ERROR'],
    [{ code: 'ECONNRESET' }, 'SCRALL_CONNECTION_ERROR'],
    [{ code: 'ECONNREFUSED' }, 'SCRALL_CONNECTION_ERROR'],
    [{ code: 'ERR_TLS_CERT_ALTNAME_INVALID' }, 'SCRALL_TLS_ERROR'],
    [{ message: 'fetch failed', cause: { code: 'ENOTFOUND' } }, 'SCRALL_DNS_ERROR'],
    [{ code: 'SENSITIVE_UNKNOWN_CODE', message: 'dni=12345678 api-key=supersecreto' }, 'SCRALL_UNKNOWN_ERROR'],
  ];
  for (const [error, technicalCode] of cases) assert.equal(classifyScrallError(error), technicalCode);

  for (const [error] of cases) {
    await assert.rejects(lookupScrall('12345678', scrallOptions(async () => { throw Object.assign(new Error(error.message || 'private detail 12345678 supersecreto'), error); })), (failure) => {
      assert.equal(failure.code, 'SCRALL_UNAVAILABLE');
      assert.equal(failure.message, 'No se pudo consultar el servicio de identidad. Puedes continuar la venta sin registrar al cliente.');
      assert.equal(failure.message.includes('12345678'), false);
      assert.equal(failure.message.includes('supersecreto'), false);
      return true;
    });
  }
});

// ---------------------------------------------------------------- identificación

test('cliente local con fecha de nacimiento: datos locales, sin Scrall ni consentimiento, felicitación una vez', async () => {
  const database = fakeDatabase();
  const local = database.seed({ nombre: 'Cliente Demo', apellido: 'Mostrador', dni: '76453210', birthDate: '2000-12-13' });
  const service = serviceFor(database);
  const lookup = countingLookup(() => { throw new Error('el cliente local no debe consultar Scrall'); });

  const first = await service.identify({ dni: '76453210', lookup });
  assert.deepEqual(first, {
    status: 'IDENTIFIED',
    customer: { id: local.id, name: 'Cliente Demo Mostrador', dni: '76453210' },
    birthday: true,
    celebrated: true,
    loyalty: { purchases: 0, milestone: null, nextMilestone: { threshold: 500, title: 'Cliente más fiel', remaining: 500 }, celebrated: false, recognized: false },
  });
  const second = await service.identify({ dni: '76453210', consent: true, lookup });
  assert.equal(second.birthday, true, 'sigue siendo su cumpleaños');
  assert.equal(second.celebrated, false, 'no se duplica la felicitación');
  assert.equal(lookup.calls.length, 0);
  assert.equal(database.greetings.size, 1);
  assert.equal(database.statements.some((sql) => sql.includes('INSERT INTO public.cliente')), false, 'no modifica datos locales');
});

test('cliente local que no cumple hoy: respuesta con la misma forma', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Rosa', apellido: null, dni: '11112222', birthDate: '1985-05-01' });
  const result = await serviceFor(database).identify({ dni: '11112222', lookup: countingLookup(null) });
  assert.deepEqual(result, { status: 'IDENTIFIED', customer: { id: 1, name: 'Rosa', dni: '11112222' }, birthday: false, celebrated: false, loyalty: { purchases: 0, milestone: null, nextMilestone: { threshold: 500, title: 'Cliente más fiel', remaining: 500 }, celebrated: false, recognized: false } });
  assert.equal(database.greetings.size, 0);
});

test('cliente nuevo: sin consentimiento no consulta; con consentimiento guarda nombre y apellido separados', async () => {
  const database = fakeDatabase();
  const service = serviceFor(database);
  const lookup = countingLookup((dni) => scrallData(dni));

  const denied = await service.identify({ dni: '12345678', consent: false, lookup });
  assert.deepEqual(denied, { status: 'CONSENT_REQUIRED', message: denied.message, birthday: false, celebrated: false });
  assert.equal(lookup.calls.length, 0);
  assert.equal(database.customers.size, 0);

  const created = await service.identify({ dni: '12345678', consent: true, lookup });
  assert.equal(created.status, 'IDENTIFIED');
  assert.equal(created.customer.name, 'ANA MARIA PEREZ LOPEZ');
  assert.deepEqual([created.birthday, created.celebrated], [true, true]);
  const stored = database.customers.get('12345678');
  assert.deepEqual([stored.nombre, stored.apellido, stored.birthDate, stored.verified], ['ANA MARIA', 'PEREZ LOPEZ', '1990-12-13', true]);

  // Ya tiene fecha local: la siguiente identificación no usa Scrall.
  const again = await service.identify({ dni: '12345678', lookup });
  assert.deepEqual([again.birthday, again.celebrated], [true, false]);
  assert.equal(lookup.calls.length, 1);
});

test('cliente con un solo apellido se registra correctamente', async () => {
  const database = fakeDatabase();
  const lookup = countingLookup((dni) => scrallData(dni, '1990-01-01', { name: 'JOHN SMITH', nombres: 'JOHN', apellidoPaterno: 'SMITH', apellidoMaterno: '' }));
  const result = await serviceFor(database).identify({ dni: '55554444', consent: true, lookup });
  assert.equal(result.customer.name, 'JOHN SMITH');
  assert.equal(database.customers.get('55554444').apellido, 'SMITH');
});

test('cliente existente sin fecha: completa solo campos vacíos y nunca sobrescribe datos locales', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Ana (registrada en caja)', apellido: 'Pérez', dni: '12345678', birthDate: null });
  const service = serviceFor(database);

  const withoutConsent = await service.identify({ dni: '12345678', lookup: countingLookup(scrallData('12345678')) });
  assert.deepEqual([withoutConsent.status, withoutConsent.customer.name, withoutConsent.birthday], ['IDENTIFIED', 'Ana (registrada en caja) Pérez', false]);

  const result = await service.identify({ dni: '12345678', consent: true, lookup: countingLookup((dni) => scrallData(dni)) });
  assert.equal(result.customer.name, 'Ana (registrada en caja) Pérez', 'nombre y apellido locales intactos');
  assert.deepEqual([result.birthday, result.celebrated], [true, true]);
  assert.equal(database.customers.get('12345678').birthDate, '1990-12-13');
});

test('cliente existente que Scrall no encuentra o con Scrall caído sigue identificado', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Luis', apellido: 'Rojas', dni: '12345678', birthDate: null });
  const service = serviceFor(database);

  const notFound = await service.identify({ dni: '12345678', consent: true, lookup: countingLookup(null) });
  assert.deepEqual([notFound.status, notFound.lookupStatus, notFound.customer.name, notFound.birthday], ['IDENTIFIED', 'NOT_FOUND', 'Luis Rojas', false]);

  const down = await service.identify({ dni: '12345678', consent: true, lookup: async () => { throw new ScrallError('SCRALL_UNAVAILABLE', 'x'); } });
  assert.deepEqual([down.status, down.lookupStatus, down.customer.name], ['IDENTIFIED', 'SCRALL_UNAVAILABLE', 'Luis Rojas']);

  const mismatch = await service.identify({ dni: '12345678', consent: true, lookup: countingLookup(scrallData('87654321')) });
  assert.deepEqual([mismatch.status, mismatch.lookupStatus], ['IDENTIFIED', 'LOOKUP_MISMATCH']);
  assert.equal(database.customers.get('12345678').birthDate, null, 'no se guardan datos de otro DNI');
});

test('cliente nuevo: not found, Scrall caído o DNI distinto no inventan información', async () => {
  const database = fakeDatabase();
  const service = serviceFor(database);
  const notFound = await service.identify({ dni: '12345678', consent: true, lookup: countingLookup(null) });
  assert.deepEqual(notFound, { status: 'NOT_FOUND', message: notFound.message, birthday: false, celebrated: false });

  await assert.rejects(service.identify({ dni: '12345678', consent: true, lookup: async () => { throw new ScrallError('SCRALL_UNAVAILABLE', 'x'); } }), { code: 'SCRALL_UNAVAILABLE' });

  const mismatch = await service.identify({ dni: '12345678', consent: true, lookup: countingLookup(scrallData('87654321')) });
  assert.equal(mismatch.status, 'LOOKUP_FAILED');
  assert.equal(database.customers.size, 0);
});

test('DNI inválido se rechaza sin consultar la base ni Scrall', async () => {
  const database = fakeDatabase();
  const lookup = countingLookup(null);
  for (const dni of ['1234567', '123456789', 'abcdefgh', 12345678, undefined]) {
    const result = await serviceFor(database).identify({ dni, consent: true, lookup });
    assert.equal(result.status, 'INVALID_DNI');
  }
  assert.equal(database.statements.length, 0);
  assert.equal(lookup.calls.length, 0);
});

test('si el registro de la felicitación falla, el cliente queda identificado y la venta continúa', async () => {
  const database = fakeDatabase({ failGreeting: true });
  database.seed({ nombre: 'Cliente Demo', apellido: 'Mostrador', dni: '76453210', birthDate: '2000-12-13' });
  const result = await serviceFor(database).identify({ dni: '76453210', lookup: countingLookup(null) });
  assert.equal(result.status, 'IDENTIFIED');
  assert.deepEqual([result.birthday, result.celebrated, result.greetingError], [true, false, true]);
  assert.match(result.message, /continuar la venta/);
});

test('concurrencia real: dos cajas identifican al mismo cliente a la vez y solo una celebra', async () => {
  const database = fakeDatabase();
  database.seed({ nombre: 'Cliente Demo', apellido: 'Mostrador', dni: '76453210', birthDate: '2000-12-13' });
  const service = serviceFor(database);
  const lookup = countingLookup(null);
  const results = await Promise.all(Array.from({ length: 5 }, () => service.identify({ dni: '76453210', lookup })));
  assert.equal(results.every((result) => result.birthday), true);
  assert.equal(results.filter((result) => result.celebrated).length, 1);
  assert.equal(database.greetings.size, 1);
  assert.equal(lookup.calls.length, 0);
});

test('concurrencia real: alta simultánea del mismo DNI nuevo crea un solo cliente y una felicitación', async () => {
  const database = fakeDatabase();
  const service = serviceFor(database);
  const lookup = countingLookup((dni) => scrallData(dni));
  const results = await Promise.all([1, 2, 3].map(() => service.identify({ dni: '12345678', consent: true, lookup })));
  assert.equal(results.every((result) => result.status === 'IDENTIFIED'), true);
  assert.equal(new Set(results.map((result) => result.customer.id)).size, 1);
  assert.equal(database.customers.size, 1);
  assert.equal(results.filter((result) => result.celebrated).length, 1);
});

test('Scrall: contrato oficial y nombres D_* heredados; nunca escribe datos en la consola', () => {
  const logs = [];
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const level of Object.keys(original)) console[level] = (...args) => logs.push(args);
  try {
    const official = parseScrallCustomer({ message: 'found data', result: { digitoVerificacion: '5', nuDni: '12345678', preNombres: 'JUAN CARLOS', apePaterno: 'GARCIA', apeMaterno: 'LOPEZ', feNacimiento: '1990-05-15' } }, '12345678');
    assert.deepEqual([official.dni, official.name, official.birthDate], ['12345678', 'JUAN CARLOS GARCIA LOPEZ', '1990-05-15']);
    const legacy = parseScrallCustomer({ message: 'found data', result: { D_NUDNI: '12345678', D_PRENOMBRES: 'JUAN', D_APEPATERNO: 'GARCIA', D_APEMATERNO: 'LOPEZ', D_FENACIMIENTO: '1990-05-15' } }, '12345678');
    assert.equal(legacy.name, 'JUAN GARCIA LOPEZ');
    assert.equal(parseScrallCustomer({ message: 'not found data', result: {} }, '12345678'), null);
  } finally {
    Object.assign(console, original);
  }
  assert.equal(logs.length, 0, 'el parser no debe registrar datos personales');
});

test('Scrall: el diagnóstico de rechazo no contiene valores personales', () => {
  const payload = { message: 'found data', result: { nuDni: '12345678', preNombres: 'JUANA XIMENA', apePaterno: 'QUISPE', apeMaterno: 'MAMANI', feNacimiento: '31/02/1990' } };
  const info = describeScrallRejection(payload, '12345678');
  assert.equal(info.reason, 'BIRTH_DATE_FORMAT');
  assert.equal(info.birthDatePattern, '99/99/9999');
  assert.deepEqual(info.keys, ['nuDni', 'preNombres', 'apePaterno', 'apeMaterno', 'feNacimiento']);
  const text = JSON.stringify(info);
  for (const value of ['12345678', 'JUANA', 'QUISPE', 'MAMANI', '1990']) assert.ok(!text.includes(value), `no debe incluir ${value}`);
  assert.equal(describeScrallRejection({ message: 'found data', result: { ...payload.result, nuDni: '87654321', feNacimiento: '1990-05-15' } }, '12345678').reason, 'DNI_MISMATCH');
  assert.equal(describeScrallRejection({ message: 'found data', result: { ...payload.result, nuDni: 12345678 } }, '12345678').reason, 'DNI_NOT_STRING');
});

// Forma exacta observada en producción el 15/12/2026 (registro sin valores):
// claves D_*, D_DIGITOVERIFICACION numérico y D_FENACIMIENTO en DD/MM/AAAA.
const realScrall = (dni, fecha = '15/05/1990', extra = {}) => ({ message: 'found data', result: {
  D_DIGITOVERIFICACION: 5, D_NUDNI: dni, D_APEPATERNO: 'GARCIA', D_APEMATERNO: 'LOPEZ', D_PRENOMBRES: 'JUAN CARLOS', D_FENACIMIENTO: fecha, ...extra } });

test('Scrall real: claves D_* y fecha DD/MM/AAAA se aceptan y la fecha se guarda como AAAA-MM-DD', async () => {
  const customer = await lookupScrall('12345678', scrallOptions(async () => json(realScrall('12345678'))));
  assert.deepEqual([customer.dni, customer.name, customer.birthDate], ['12345678', 'JUAN CARLOS GARCIA LOPEZ', '1990-05-15']);
  assert.equal(parseScrallCustomer(realScrall('12345678', '29/02/2000'), '12345678').birthDate, '2000-02-29');
});

test('Scrall real: se mantienen las validaciones de identidad y de fecha', async () => {
  assert.equal(parseScrallCustomer(realScrall('87654321'), '12345678'), null, 'DNI de otra persona');
  assert.equal(parseScrallCustomer(realScrall('12345678', '31/02/1990'), '12345678'), null, 'fecha imposible');
  assert.equal(parseScrallCustomer(realScrall('12345678', '05/15/1990'), '12345678'), null, 'mes 15');
  assert.equal(parseScrallCustomer(realScrall('12345678', '15-05-1990'), '12345678'), null, 'formato desconocido');
  assert.equal(parseScrallCustomer(realScrall('12345678', '15/05/1990', { D_PRENOMBRES: '' }), '12345678'), null, 'sin nombres');
  await assert.rejects(lookupScrall('12345678', scrallOptions(async () => json(realScrall('87654321')))), { code: 'SCRALL_INCOMPLETE' });
  assert.equal(normalizeScrallDate(' 01/12/2000 '), '2000-12-01');
  assert.equal(normalizeScrallDate('2000-12-01'), '2000-12-01');
});
