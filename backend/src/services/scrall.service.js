// Contrato (https://scrall.net/apis/reniec_basico): POST JSON {"dni":"########"},
// cabecera "Authorization: Basic <clave>" con la clave tal cual, sin codificar.
const ENDPOINT = 'https://api.scrall.net/v1/reniec/basico';
// Plan Básico: 2 peticiones cada 10 s por clave. El límite es por clave, por
// eso el limitador es compartido por todo el proceso (todas las cajas).
const WINDOW_MS = 10_000;
const MAX_REQUESTS = 2;
const DNI_PATTERN = /^\d{8}$/;
const NAME_MAX = 100;
const SURNAME_MAX = 60;

const TECHNICAL_CODES = new Set([
  'SCRALL_TIMEOUT',
  'SCRALL_DNS_ERROR',
  'SCRALL_CONNECTION_ERROR',
  'SCRALL_TLS_ERROR',
  'SCRALL_AUTH_ERROR',
  'SCRALL_HTTP_ERROR',
  'SCRALL_PROVIDER_RATE_LIMIT',
  'SCRALL_UNKNOWN_ERROR',
]);
const TIMEOUT_CODES = new Set(['ABORT_ERR', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);
const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'ENODATA']);
const CONNECTION_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_SOCKET',
]);
const TLS_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_CERT_ALTNAME_FORMAT',
  'ERR_SSL_CERTIFICATE_VERIFY_FAILED',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION',
]);
// Fallos en los que la petición no llegó a Scrall: no consumen cupo del plan.
const NOT_SENT_CODES = new Set(['SCRALL_DNS_ERROR', 'SCRALL_CONNECTION_ERROR', 'SCRALL_TLS_ERROR']);

const UNAVAILABLE_MESSAGE = 'No se pudo consultar el servicio de identidad. Puedes continuar la venta sin registrar al cliente.';

export class ScrallError extends Error {
  constructor(code, message, technicalCode = 'SCRALL_UNKNOWN_ERROR') {
    super(message);
    this.name = 'ScrallError';
    this.code = code;
    this.technicalCode = TECHNICAL_CODES.has(technicalCode) ? technicalCode : 'SCRALL_UNKNOWN_ERROR';
  }
}

/** Ventana deslizante en memoria. Inyectable para pruebas. */
export function createRateLimiter({ windowMs = WINDOW_MS, max = MAX_REQUESTS } = {}) {
  const times = [];
  const prune = (now) => { while (times.length && now - times[0] >= windowMs) times.shift(); };
  return {
    tryAcquire(now) {
      prune(now);
      if (times.length >= max) return null;
      times.push(now);
      return () => { const index = times.indexOf(now); if (index !== -1) times.splice(index, 1); };
    },
    /** Milisegundos hasta que se libere un turno. */
    retryIn(now) {
      prune(now);
      return times.length < max ? 0 : Math.max(1, times[0] + windowMs - now);
    },
    reset() { times.length = 0; },
    get size() { return times.length; },
  };
}

export const scrallRateLimiter = createRateLimiter();

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Toma un turno; si no hay, espera hasta maxWaitMs en total. Devuelve null si no lo consigue. */
async function acquireTurn(limiter, { now, sleep, maxWaitMs }) {
  let waited = 0;
  for (;;) {
    const release = limiter.tryAcquire(now());
    if (release) return release;
    const wait = limiter.retryIn(now());
    if (waited + wait > maxWaitMs) return null;
    await sleep(wait);
    waited += wait;
  }
}

export function classifyScrallError(error) {
  let current = error;
  const seen = new Set();
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const code = typeof current.code === 'string' ? current.code.toUpperCase() : '';
    const name = typeof current.name === 'string' ? current.name : '';
    if (TIMEOUT_CODES.has(code) || name === 'TimeoutError' || name === 'AbortError'
      || (typeof current.message === 'string' && /\b(timeout|timed out)\b/i.test(current.message))) {
      return 'SCRALL_TIMEOUT';
    }
    if (TLS_CODES.has(code)) return 'SCRALL_TLS_ERROR';
    if (DNS_CODES.has(code)) return 'SCRALL_DNS_ERROR';
    if (CONNECTION_CODES.has(code)) return 'SCRALL_CONNECTION_ERROR';
    current = current.cause;
  }
  return 'SCRALL_UNKNOWN_ERROR';
}

const cleanText = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');

export function parseScrallCustomer(payload, requestedDni) {
  if (!payload || payload.message !== 'found data' || !payload.result || typeof payload.result !== 'object') {
    return null;
  }
  // Respuesta REAL observada en producción (15/12/2026, registro sin valores):
  // D_DIGITOVERIFICACION (number), D_NUDNI, D_PRENOMBRES, D_APEPATERNO, D_APEMATERNO
  // y D_FENACIMIENTO en formato DD/MM/AAAA. La documentación pública describe en
  // cambio nuDni, preNombres... y AAAA-MM-DD; se aceptan ambas formas.
  const r = payload.result;
  const nuDni = r.nuDni ?? r.D_NUDNI;
  const preNombres = r.preNombres ?? r.D_PRENOMBRES;
  const apePaterno = r.apePaterno ?? r.D_APEPATERNO;
  const apeMaterno = r.apeMaterno ?? r.D_APEMATERNO;
  const feNacimiento = normalizeScrallDate(r.feNacimiento ?? r.D_FENACIMIENTO);

  const nombres = cleanText(preNombres);
  const apellidoPaterno = cleanText(apePaterno);
  const apellidoMaterno = cleanText(apeMaterno);
  // Se admite un solo apellido (paterno o materno), nunca ninguno.
  const apellidos = [apellidoPaterno, apellidoMaterno].filter(Boolean).join(' ');

  if (
    typeof nuDni !== 'string' || nuDni !== requestedDni
    || !nombres || !apellidos
    || nombres.length > NAME_MAX || apellidos.length > SURNAME_MAX
    || !isValidDate(feNacimiento)
  ) {
    return null;
  }

  return {
    dni: nuDni,
    name: `${nombres} ${apellidos}`,
    nombres,
    apellidoPaterno,
    apellidoMaterno,
    birthDate: feNacimiento,
  };
}

/**
 * Describe por qué se rechazó una respuesta "found data" SIN incluir ningún valor:
 * nombres de campo, tipos, longitudes y el patrón de la fecha con cada dígito
 * sustituido por 9 y cada letra por A. Sirve para diagnosticar el contrato real.
 */
export function describeScrallRejection(payload, requestedDni) {
  const r = payload && typeof payload.result === 'object' && payload.result ? payload.result : null;
  const shape = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);
  const mask = (value) => (typeof value === 'string' ? value.replace(/\d/g, '9').replace(/[^\d9\s\-/.:T]/gi, 'A').slice(0, 30) : null);
  if (!r) return { reason: 'NO_RESULT_OBJECT', resultType: shape(payload?.result) };
  const dni = r.nuDni ?? r.D_NUDNI;
  const rawDate = r.feNacimiento ?? r.D_FENACIMIENTO;
  const date = normalizeScrallDate(rawDate);
  const names = cleanText(r.preNombres ?? r.D_PRENOMBRES);
  const surnames = [cleanText(r.apePaterno ?? r.D_APEPATERNO), cleanText(r.apeMaterno ?? r.D_APEMATERNO)].filter(Boolean).join(' ');
  let reason = 'UNKNOWN';
  if (typeof dni !== 'string') reason = 'DNI_NOT_STRING';
  else if (dni !== requestedDni) reason = 'DNI_MISMATCH';
  else if (!names) reason = 'NAMES_MISSING';
  else if (!surnames) reason = 'SURNAMES_MISSING';
  else if (names.length > NAME_MAX || surnames.length > SURNAME_MAX) reason = 'NAME_TOO_LONG';
  else if (!isValidDate(date)) reason = 'BIRTH_DATE_FORMAT';
  return {
    reason,
    keys: Object.keys(r).slice(0, 30),
    types: Object.fromEntries(Object.entries(r).slice(0, 30).map(([key, value]) => [key, shape(value)])),
    dniLength: typeof dni === 'string' || typeof dni === 'number' ? String(dni).length : null,
    birthDatePattern: mask(rawDate),
  };
}

function httpError(status) {
  if (status === 429) {
    return new ScrallError('SCRALL_RATE_LIMITED', 'Scrall alcanzó su límite de consultas. Puedes continuar la venta y reintentar más tarde.', 'SCRALL_PROVIDER_RATE_LIMIT');
  }
  if (status === 401 || status === 403) {
    return new ScrallError('SCRALL_HTTP_ERROR', 'La configuración de Scrall no es válida o no tiene permiso. Puedes continuar la venta sin registrar al cliente.', 'SCRALL_AUTH_ERROR');
  }
  return new ScrallError('SCRALL_HTTP_ERROR', 'Scrall no pudo completar la consulta. Puedes continuar la venta sin registrar al cliente.', 'SCRALL_HTTP_ERROR');
}

export async function lookupScrall(dni, {
  apiKey = process.env.SCRALL_API_KEY,
  fetchImpl = fetch,
  now = Date.now,
  timeoutMs = 5000,
  limiter = scrallRateLimiter,
  maxWaitMs = 0,
  sleep = pause,
} = {}) {
  if (typeof dni !== 'string' || !DNI_PATTERN.test(dni)) {
    throw new ScrallError('SCRALL_INVALID_DNI', 'El DNI debe tener 8 dígitos.');
  }
  if (!apiKey) {
    throw new ScrallError('SCRALL_NOT_CONFIGURED', 'La consulta externa no está configurada. La venta puede continuar sin identificar al cliente.');
  }
  const release = await acquireTurn(limiter, { now, sleep, maxWaitMs });
  if (!release) {
    throw new ScrallError('SCRALL_RATE_LIMITED', 'El servicio de identidad está atendiendo otras consultas. Puedes continuar la venta o volver a consultar.');
  }

  // Un único plazo cubre la conexión y la lectura del cuerpo.
  const signal = AbortSignal.timeout(timeoutMs);
  let response;
  try {
    response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Basic ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dni }),
      signal,
    });
  } catch (error) {
    const technicalCode = classifyScrallError(error);
    if (NOT_SENT_CODES.has(technicalCode)) release();
    throw new ScrallError('SCRALL_UNAVAILABLE', UNAVAILABLE_MESSAGE, technicalCode);
  }

  let text;
  try {
    text = await response.text();
  } catch (error) {
    throw new ScrallError('SCRALL_UNAVAILABLE', UNAVAILABLE_MESSAGE, classifyScrallError(error));
  }

  if (!response.ok) throw httpError(response.status);

  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }

  if (payload?.message === 'not found data') return null;
  if (typeof payload?.message === 'string' && /rate limit/i.test(payload.message)) throw httpError(429);

  const customer = parseScrallCustomer(payload, dni);
  if (customer) return customer;
  
  if (payload?.message === 'found data') {
    // Sin valores: solo motivo, nombres de campo, tipos y patrón de la fecha.
    console.warn(JSON.stringify({ level: 'warn', area: 'scrall', event: 'response_rejected', ...describeScrallRejection(payload, dni) }));
    throw new ScrallError(
      'SCRALL_INCOMPLETE',
      'Scrall devolvió datos incompletos o de otro DNI. No se registró al cliente; puedes continuar la venta.'
    );
  }

  // Errores de negocio de Scrall con HTTP 200 (sin créditos, clave desactivada, etc.).
  throw new ScrallError('SCRALL_UNAVAILABLE', 'Scrall no devolvió datos utilizables. Puedes continuar la venta sin registrar al cliente.');
}

/** DD/MM/AAAA (RENIEC) o AAAA-MM-DD a AAAA-MM-DD; cualquier otro valor queda igual y no valida. */
export function normalizeScrallDate(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  return dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : trimmed;
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
