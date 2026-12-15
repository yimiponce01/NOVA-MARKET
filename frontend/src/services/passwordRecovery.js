/*
 * Marca de recuperación de contraseña.
 *
 * El enlace del correo abre una sesión real de Supabase, pero solo debe servir para
 * cambiar la contraseña de SU cuenta: no da acceso a la aplicación ni autoriza a
 * cambiar la de otra cuenta abierta en el navegador. La marca guarda el id del usuario
 * del enlace (no es secreto) y está en localStorage porque Supabase comparte la sesión
 * entre pestañas.
 */
const KEY = 'nova-password-recovery';

export const getRecoveryUser = () => localStorage.getItem(KEY);
export const clearRecovery = () => localStorage.removeItem(KEY);
export function markRecovery(userId) {
  if (userId) localStorage.setItem(KEY, userId);
}

export function isRecoverySession(session) {
  const userId = getRecoveryUser();
  return Boolean(userId && session?.user?.id === userId);
}

function subjectOf(token) {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || null;
  } catch { return null; }
}

/** Debe ejecutarse antes de crear el cliente de Supabase, que consume y borra el hash de la URL. */
export function captureRecoveryLink(hash = window.location.hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const token = params.get('access_token');
  if (!token && !params.get('error') && !params.get('error_code')) return;
  clearRecovery(); // un enlace nuevo, o uno vencido, invalida cualquier recuperación anterior
  if (token && params.get('type') === 'recovery') markRecovery(subjectOf(token));
}
