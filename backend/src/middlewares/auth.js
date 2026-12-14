import { env } from '../config/env.js';
import { UserRepository } from '../repositories/user.repository.js';
import { AppError } from '../utils/AppError.js';

const users = new UserRepository();

// Códigos de error de Supabase Auth (GoTrue) que indican que el token no autentica a nadie.
// Observados con GoTrue v2.199 en el stack E2E local: bad_jwt (firma, formato o expiración)
// y session_not_found (sesión revocada). Cualquier otro 403 del proveedor se mantiene como 403.
const INVALID_SESSION_CODES = new Set(['bad_jwt', 'no_authorization', 'session_not_found', 'session_expired', 'user_not_found']);

function logAuthFailure(event, fields = {}) {
  // Never include request headers, tokens, provider response bodies, or key values.
  console.error(JSON.stringify({ level: 'error', area: 'auth', event, ...fields }));
}

function safeCode(error) {
  return error?.code || error?.cause?.code || error?.name || 'UNKNOWN';
}

function isDatabaseConnectionError(error) {
  return String(error?.code || error?.cause?.code || '').startsWith('08')
    || ['ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(error?.code)
    || ['ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(error?.cause?.code);
}

export async function authenticate(req, _res, next) {
  const match = req.headers.authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return next(new AppError('Se requiere autenticación.', 401, 'AUTH_REQUIRED'));

  let response;
  try {
    // Supabase Auth validates the token signature, expiry, issuer and audience.
    response = await fetch(`${env.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: env.supabaseAnonKey, Authorization: `Bearer ${match[1]}` },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    const errorCode = safeCode(error);
    logAuthFailure('provider_request_failed', { errorCode });
    return next(new AppError('No se pudo contactar al proveedor de identidad.', 503, 'AUTH_PROVIDER_UNAVAILABLE'));
  }

  if (!response.ok) {
    const providerError = await response.json().catch(() => ({}));
    const providerMessage = String(providerError.message || providerError.msg || providerError.code || '');
    // GoTrue v2 responde { code: <HTTP>, error_code: 'bad_jwt', msg }; versiones anteriores usaban code/error.
    const providerCode = String(providerError.error_code || providerError.code || providerError.error || 'UNKNOWN').slice(0, 80);
    logAuthFailure('provider_rejected_token', { httpStatus: response.status, providerCode });
    if (response.status === 401 && /invalid api key|missing api key|api key.*(invalid|missing)/i.test(providerMessage)) {
      return next(new AppError('La clave pública configurada para validar sesiones no es válida.', 503, 'AUTH_PROVIDER_CONFIG'));
    }
    // GoTrue responde 403 (no 401) cuando el JWT es inválido, manipulado, expirado o su
    // sesión fue revocada (códigos bad_jwt, session_not_found...). Para la API eso es una
    // autenticación fallida: 401 INVALID_TOKEN, así el frontend cierra la sesión.
    if (response.status === 401 || (response.status === 403 && INVALID_SESSION_CODES.has(providerCode))) {
      return next(new AppError('La sesión de Supabase es inválida o expiró.', 401, 'INVALID_TOKEN'));
    }
    if (response.status === 403) {
      return next(new AppError('Supabase rechazó la identidad autenticada.', 403, 'AUTH_IDENTITY_REJECTED'));
    }
    return next(new AppError('Supabase no pudo validar la sesión en este momento.', 503, 'AUTH_PROVIDER_UNAVAILABLE'));
  }

  let identity;
  try {
    identity = await response.json();
  } catch (error) {
    logAuthFailure('provider_invalid_response', { errorCode: safeCode(error) });
    return next(new AppError('Supabase devolvió una respuesta de identidad inválida.', 502, 'AUTH_PROVIDER_INVALID_RESPONSE'));
  }
  if (!identity?.id) {
    logAuthFailure('provider_identity_missing_id', { httpStatus: response.status });
    return next(new AppError('Supabase devolvió una respuesta de identidad inválida.', 502, 'AUTH_PROVIDER_INVALID_RESPONSE'));
  }

  let profile;
  try {
    profile = await users.findByAuthUserId(identity.id);
  } catch (error) {
    const dbCode = safeCode(error);
    if (error?.code === '42703' || error?.cause?.code === '42703') {
      logAuthFailure('profile_schema_error', { dbCode });
      return next(new AppError('El esquema de perfiles no contiene los campos requeridos para vincular Supabase Auth.', 500, 'PROFILE_SCHEMA_ERROR'));
    }
    if (isDatabaseConnectionError(error)) {
      logAuthFailure('profile_database_unavailable', { dbCode });
      return next(new AppError('No se pudo consultar la base de datos de perfiles.', 503, 'DATABASE_UNAVAILABLE'));
    }
    logAuthFailure('profile_lookup_failed', { dbCode });
    return next(new AppError('No se pudo consultar el perfil de usuario.', 500, 'PROFILE_LOOKUP_FAILED'));
  }

  if (!profile) return next(new AppError('La cuenta no está vinculada a NOVA MARKET.', 403, 'PROFILE_NOT_LINKED'));
  if (profile.estado !== 'ACTIVO') return next(new AppError('La cuenta no está activa.', 403, 'USER_INACTIVE'));
  req.user = { sub: profile.id_usuario, role: profile.rol, authUserId: identity.id, email: identity.email };
  next();
}

export const authorize = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user?.role)) {
    return next(new AppError('No tienes permiso para realizar esta operación.', 403, 'FORBIDDEN'));
  }
  next();
};
