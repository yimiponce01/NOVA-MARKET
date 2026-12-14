import { transaction } from '../config/database.js';
import { LoyaltyMilestoneService } from './loyalty.service.js';

export const BIRTHDAY_TIME_ZONE = 'America/Lima';
const DNI_PATTERN = /^\d{8}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NAME_MAX = 100;
const SURNAME_MAX = 60;

// fecha_nacimiento se lee como texto AAAA-MM-DD en PostgreSQL: evita que pg
// convierta DATE a Date en la zona horaria del servidor y el día se desplace.
const BIRTH_DATE_TEXT = (column) => `to_char(${column}, 'YYYY-MM-DD') AS "birthDate"`;
const CUSTOMER_COLUMNS = `id_cliente AS id, nombre, apellido, dni, ${BIRTH_DATE_TEXT('fecha_nacimiento')}`;

export function isValidDni(dni) {
  return typeof dni === 'string' && DNI_PATTERN.test(dni);
}

export function localDateInLima(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BIRTHDAY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${value.year}-${value.month}-${value.day}`;
}

/**
 * Normaliza una fecha a AAAA-MM-DD. Un Date (DATE devuelto por pg) se lee con
 * sus componentes locales, que es como pg lo construye (medianoche local).
 */
export function normalizeDate(value) {
  if (typeof value === 'string') {
    const candidate = value.slice(0, 10);
    return DATE_PATTERN.test(candidate) && isRealDate(candidate) ? candidate : null;
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const pad = (number) => String(number).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return null;
}

/**
 * Compara mes y día sin el año. Regla aprobada: el 29 de febrero solo
 * coincide con un 29 de febrero (no se traslada a otra fecha).
 */
export function isBirthday(birthDate, localDate = localDateInLima()) {
  const birth = normalizeDate(birthDate);
  const today = normalizeDate(localDate);
  if (!birth || !today) return false;
  return birth.slice(5) === today.slice(5);
}

/**
 * Construye nombre y apellido desde los datos devueltos por la consulta de
 * identidad. Admite un solo apellido. Devuelve null si los datos no sirven.
 */
export function customerNamesFrom(data) {
  const clean = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');
  const nombre = clean(data?.nombres);
  const apellido = [clean(data?.apellidoPaterno), clean(data?.apellidoMaterno)].filter(Boolean).join(' ');
  if (!nombre || !apellido || nombre.length > NAME_MAX || apellido.length > SURNAME_MAX) return null;
  return { nombre, apellido };
}

const fullName = (customer) => [customer.nombre, customer.apellido]
  .map((part) => (typeof part === 'string' ? part.trim() : ''))
  .filter(Boolean).join(' ');

const unidentified = (status, message) => ({ status, message, birthday: false, celebrated: false });

export class BirthdayService {
  constructor({ runTransaction = transaction, now = () => new Date(), logger = console, loyalty } = {}) {
    this.runTransaction = runTransaction;
    this.now = now;
    this.logger = logger;
    // Hitos de fidelidad: mismo ejecutor de transacciones que el resto de la identificación.
    this.loyalty = loyalty || new LoyaltyMilestoneService({ runTransaction });
  }

  async findByDni(dni) {
    return this.runTransaction(async (db) => {
      const result = await db.query(`SELECT ${CUSTOMER_COLUMNS} FROM public.cliente WHERE dni = $1`, [dni]);
      return result.rows[0] || null;
    });
  }

  /**
   * Flujo:
   * 1. Busca el DNI en PostgreSQL. Si el cliente existe con fecha de
   *    nacimiento se usan sus datos locales y nunca se consulta Scrall.
   * 2. Si no existe o le falta la fecha, exige consentimiento y consulta
   *    `lookup` (Scrall). Solo completa campos vacíos: no sobrescribe datos
   *    personales locales.
   * 3. birthday = hoy (America/Lima) es su cumpleaños.
   *    celebrated = esta solicitud registró la felicitación del día.
   * 4. loyalty = compras pagadas acumuladas e hito de fidelidad. Solo se
   *    registra y celebra (loyalty.celebrated) cuando NO es su cumpleaños.
   */
  async identify({ dni, consent = false, lookup }) {
    if (!isValidDni(dni)) return unidentified('INVALID_DNI', 'Ingresa un DNI válido de 8 dígitos.');

    const existing = await this.findByDni(dni);
    if (existing && normalizeDate(existing.birthDate)) return this.identified(existing);

    if (!consent) {
      if (existing) return this.identified(existing);
      return unidentified('CONSENT_REQUIRED', 'Solicita autorización para consultar y guardar los datos del cliente.');
    }

    let data;
    try {
      data = await lookup(dni);
    } catch (error) {
      // Un cliente local sigue identificado aunque la consulta externa falle.
      if (existing) {
        return this.identified(existing, {
          lookupStatus: typeof error?.code === 'string' ? error.code : 'LOOKUP_FAILED',
          message: 'No se pudo consultar la fecha de nacimiento. El cliente quedó identificado con sus datos locales.',
        });
      }
      throw error;
    }

    if (!data) {
      if (existing) {
        return this.identified(existing, {
          lookupStatus: 'NOT_FOUND',
          message: 'Scrall no encontró datos para ese DNI. El cliente quedó identificado con sus datos locales.',
        });
      }
      return unidentified('NOT_FOUND', 'Scrall no encontró datos para ese DNI. Puedes continuar la venta.');
    }

    const names = customerNamesFrom(data);
    const birthDate = normalizeDate(data.birthDate);
    if (data.dni !== dni || !names || !birthDate) {
      const message = 'La consulta devolvió datos que no corresponden al DNI solicitado. No se guardó información; puedes continuar la venta.';
      if (existing) return this.identified(existing, { lookupStatus: 'LOOKUP_MISMATCH', message });
      return unidentified('LOOKUP_FAILED', message);
    }

    const customer = await this.saveVerified(dni, names, birthDate);
    if (!customer) return unidentified('LOOKUP_FAILED', 'No se pudo guardar el cliente. Puedes continuar la venta.');
    return this.identified(customer);
  }

  /**
   * Inserta o completa el cliente en una sola sentencia. ON CONFLICT (dni)
   * usa la restricción UNIQUE cliente_dni_key y resuelve inserciones
   * concurrentes. Regla explícita de no sobrescritura: nombre, apellido y
   * fecha de nacimiento locales se conservan; solo se rellenan si están vacíos.
   */
  async saveVerified(dni, { nombre, apellido }, birthDate) {
    return this.runTransaction(async (db) => {
      const result = await db.query(`
        INSERT INTO public.cliente AS c
          (nombre, apellido, dni, fecha_nacimiento, tipo_cliente,
           datos_verificados, verificado_en, consentimiento_datos_en)
        VALUES ($1, $2, $3, $4::date, 'NATURAL', TRUE, now(), now())
        ON CONFLICT (dni) DO UPDATE SET
          apellido = CASE WHEN c.apellido IS NULL OR c.apellido = '' THEN EXCLUDED.apellido ELSE c.apellido END,
          fecha_nacimiento = COALESCE(c.fecha_nacimiento, EXCLUDED.fecha_nacimiento),
          datos_verificados = TRUE,
          verificado_en = now(),
          consentimiento_datos_en = now()
        RETURNING c.id_cliente AS id, c.nombre, c.apellido, c.dni,
                  ${BIRTH_DATE_TEXT('c.fecha_nacimiento')}
      `, [nombre, apellido, dni, birthDate]);
      return result.rows[0] || null;
    });
  }

  async recordGreeting(customerId, localDate) {
    return this.runTransaction(async (db) => {
      const result = await db.query(`
        INSERT INTO public.felicitacion_cumpleanos (id_cliente, fecha_local)
        VALUES ($1, $2::date)
        ON CONFLICT (id_cliente, fecha_local) DO NOTHING
        RETURNING id_felicitacion
      `, [customerId, localDate]);
      return result.rowCount === 1;
    });
  }

  async identified(customer, extra = {}) {
    const today = localDateInLima(this.now());
    const birthday = isBirthday(customer.birthDate, today);
    const response = {
      status: 'IDENTIFIED',
      customer: { id: customer.id, name: fullName(customer), dni: String(customer.dni).trim() },
      birthday,
      celebrated: false,
      ...extra,
    };

    if (birthday) {
      try {
        response.celebrated = await this.recordGreeting(customer.id, today);
      } catch (error) {
        // El registro de la felicitación nunca bloquea la identificación ni la venta.
        this.logger?.warn?.('[birthday] No se pudo registrar la felicitación', { code: error?.code });
        response.greetingError = true;
        response.message ??= 'Hoy es su cumpleaños, pero no se pudo registrar la felicitación. Puedes continuar la venta.';
      }
    }

    // Fidelidad: el cumpleaños tiene prioridad. Ese día no se registra el hito
    // (queda pendiente para la siguiente consulta) y no se celebra.
    try {
      response.loyalty = await this.loyalty.evaluate(customer.id, { record: !birthday });
    } catch (error) {
      // La fidelidad nunca bloquea la identificación ni la venta.
      this.logger?.warn?.('[loyalty] No se pudo evaluar la fidelidad', { code: error?.code });
      response.loyalty = null;
    }
    return response;
  }
}

function isRealDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const birthdayService = new BirthdayService();
