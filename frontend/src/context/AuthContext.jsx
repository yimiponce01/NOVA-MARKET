import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/apiClient.js';
import { subscribeAuth, supabaseAuth } from '../services/supabaseAuth.js';
import { clearRecovery, isRecoverySession, markRecovery } from '../services/passwordRecovery.js';
import { AuthContext } from './authContext.js';

/** Errores de /auth/me que significan "esta identidad no puede entrar": se cierra la sesión de Supabase. */
const REJECTED = new Set(['AUTH_REQUIRED', 'INVALID_TOKEN', 'PROFILE_NOT_LINKED', 'USER_INACTIVE', 'AUTH_IDENTITY_REJECTED']);

/**
 * Clasifica un fallo al verificar el perfil:
 * - rejected: credencial o perfil inválido (401 o 403 de identidad) -> sin sesión, con su causa.
 * - unavailable: el backend o Supabase no respondieron (429, 5xx, red) -> no es falta de permisos;
 *   no se concede acceso ni se cierra la sesión, se ofrece reintentar.
 */
export function classifyAuthError(error) {
  const rejected = error?.status === 401 || REJECTED.has(error?.code);
  let message = error?.message || 'No se pudo verificar la sesión.';
  if (error?.status === 429) message = 'Demasiadas verificaciones de sesión en poco tiempo. Espera un momento y vuelve a intentarlo.';
  else if (!error?.status) message = 'No se pudo conectar con el servidor de NOVA MARKET para verificar la sesión.';
  return { kind: rejected ? 'rejected' : 'unavailable', status: error?.status ?? null, code: error?.code || null, message };
}

export function AuthProvider({ children }) {
  // status: checking (verificando con el backend) | authenticated | anonymous | error (no se pudo verificar)
  const [state, setState] = useState({ status: 'checking', session: null, error: null });
  const stateRef = useRef(state);
  const generation = useRef(0);
  const inFlight = useRef(null); // { token, promise }: una sola verificación por token (se conserva si tuvo éxito)
  const lastAuthSession = useRef(null);

  const commit = useCallback((next) => { stateRef.current = next; setState(next); }, []);

  const verifyProfile = useCallback((token) => {
    if (inFlight.current?.token === token) return inFlight.current.promise;
    // Solo un fallo libera la entrada: así un token ya verificado no se vuelve a consultar.
    const promise = api.me(token).catch((error) => {
      if (inFlight.current?.promise === promise) inFlight.current = null;
      throw error;
    });
    inFlight.current = { token, promise };
    return promise;
  }, []);

  /**
   * Aplica una sesión de Supabase: solo se concede acceso cuando el backend
   * confirma identidad, perfil y rol. Las respuestas de verificaciones
   * anteriores se descartan (generation) para evitar condiciones de carrera.
   */
  const apply = useCallback(async (authSession, event) => {
    lastAuthSession.current = authSession || null;
    const current = stateRef.current;
    if (!authSession?.access_token) {
      generation.current += 1;
      inFlight.current = null;
      clearRecovery();
      commit({ status: 'anonymous', session: null, error: current.error });
      return null;
    }
    // Enlace de recuperación: no es un inicio de sesión. No se consulta el perfil (una cuenta
    // sin perfil recibía 403 y se cerraba la sesión antes de guardar la contraseña) ni se da acceso.
    if (event === 'PASSWORD_RECOVERY') markRecovery(authSession.user?.id);
    if (isRecoverySession(authSession)) {
      generation.current += 1;
      inFlight.current = null;
      commit({ status: 'anonymous', session: null, error: null, recovery: true });
      return null;
    }
    if (current.status === 'authenticated') {
      // Mismo token (p. ej. SIGNED_IN al volver a la pestaña): nada que verificar.
      if (current.session.access_token === authSession.access_token) return current.session;
      // Renovación del token del mismo usuario: el perfil no cambia y el backend valida cada petición.
      if (event === 'TOKEN_REFRESHED' && current.session.authUserId === authSession.user?.id) {
        const refreshed = { ...authSession, authUserId: authSession.user?.id, user: current.session.user };
        commit({ ...current, session: refreshed });
        return refreshed;
      }
    }
    const id = ++generation.current;
    if (current.status !== 'checking' || current.session) commit({ status: 'checking', session: null, error: null });
    try {
      const profile = await verifyProfile(authSession.access_token);
      if (id !== generation.current) return null;
      const session = { ...authSession, authUserId: authSession.user?.id, user: profile };
      commit({ status: 'authenticated', session, error: null });
      return session;
    } catch (failure) {
      if (id !== generation.current) return null;
      const error = classifyAuthError(failure);
      if (error.kind === 'rejected') {
        generation.current += 1; // el SIGNED_OUT que sigue no debe borrar la causa
        commit({ status: 'anonymous', session: null, error });
        await supabaseAuth.signOut().catch(() => {});
      } else {
        commit({ status: 'error', session: null, error });
      }
      throw Object.assign(new Error(error.message), { status: error.status, code: error.code, kind: error.kind });
    }
  }, [commit, verifyProfile]);

  useEffect(() => {
    let alive = true;
    const unsubscribe = subscribeAuth((session, event) => { if (alive) apply(session, event).catch(() => {}); });
    supabaseAuth.consumeRedirectSession()
      .then((session) => (alive ? apply(session, 'INITIAL_SESSION') : null))
      .catch((error) => {
        if (alive && stateRef.current.status === 'checking') commit({ status: 'error', session: null, error: classifyAuthError(error) });
      });
    return () => { alive = false; unsubscribe(); };
  }, [apply, commit]);

  const login = useCallback(async (email, password) => {
    commit({ ...stateRef.current, error: null });
    const authSession = await supabaseAuth.signIn(email, password);
    // SIGNED_IN ya pudo iniciar la verificación de este token: se reutiliza la misma petición.
    const session = await apply(authSession, 'LOGIN');
    if (!session) throw new Error('No se pudo completar el inicio de sesión. Inténtalo de nuevo.');
    return session;
  }, [apply, commit]);

  const logout = useCallback(async () => {
    generation.current += 1;
    inFlight.current = null;
    commit({ status: 'anonymous', session: null, error: null });
    try { await supabaseAuth.signOut(); } catch { /* El cierre local se mantiene aunque Supabase no responda. */ }
  }, [commit]);

  const retry = useCallback(async () => {
    const session = lastAuthSession.current || await supabaseAuth.getSession().catch(() => null);
    return apply(session, 'RETRY').catch(() => null);
  }, [apply]);

  const value = useMemo(() => ({
    session: state.session,
    status: state.status,
    checking: state.status === 'checking',
    recovery: Boolean(state.recovery),
    authError: state.error,
    login,
    logout,
    retry,
  }), [state, login, logout, retry]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
