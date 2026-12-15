import rateLimit from 'express-rate-limit';

/*
 * Protección de POST /api/clientes/identificar. No hay cupo por jornada: un cajero con
 * sesión válida puede identificar clientes de forma consecutiva (cada venta con cliente
 * hace dos consultas y todas las cajas de la tienda comparten IP).
 */
const WINDOW_MS = 60 * 1000;
export const REJECTED_PER_MINUTE = 60;
export const AUTOMATION_PER_MINUTE = 120;

const reply = (code, message) => ({ success: false, code, message });

/** Antes de autenticar, por IP: solo suman los intentos sin sesión válida o sin permiso. */
export const rejectedIdentificationLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: REJECTED_PER_MINUTE,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => ![401, 403].includes(res.statusCode),
  message: reply('TOO_MANY_REJECTED_REQUESTS', 'Demasiados intentos sin una sesión válida. Espera un minuto.'),
});

/** Tras autenticar, por usuario: 2 consultas por segundo durante un minuto, fuera del alcance de una persona. */
export const automatedIdentificationLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: AUTOMATION_PER_MINUTE,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user.sub}`,
  message: reply('AUTOMATED_USE_DETECTED', 'Se detectó un uso automatizado de la identificación de clientes.'),
});
