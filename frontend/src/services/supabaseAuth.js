import { supabase } from './supabaseClient.js';
import { clearRecovery, getRecoveryUser, isRecoverySession, markRecovery } from './passwordRecovery.js';

export const supabaseAuth = {
  async getSession() {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    return data.session;
  },

  async getAccessToken() {
    const session = await this.getSession();
    return session?.access_token || null;
  },

  async signIn(email, password) {
    // Entrar con contraseña termina una recuperación pendiente; si falla, se conserva.
    const recoveryUser = getRecoveryUser();
    clearRecovery();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      markRecovery(recoveryUser);
      throw error;
    }
    if (!data.session?.access_token) throw new Error('Supabase no devolvió una sesión de acceso.');
    return data.session;
  },

  async signUp({ name, surname, email, password }) {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { nombre: name, apellido: surname },
        emailRedirectTo: `${window.location.origin}/login`,
      },
    });
    if (error) throw error;
    return data;
  },

  async signOut() {
    try {
      // scope 'local': cierra solo esta sesión. El valor por defecto ('global') revoca
      // las sesiones de la cuenta en todos los dispositivos, y la cuenta del cajero
      // se usa en varias cajas a la vez.
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
    } finally {
      localStorage.removeItem('nova-supabase-auth');
      sessionStorage.removeItem('nova-auth-redirect');
      sessionStorage.removeItem('nova-session');
    }
  },

  async resetPassword(email) {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/restablecer-contrasena`,
    });
    if (error) throw error;
  },

  async updatePassword(password) {
    // updateUser cambia la cuenta de la sesión activa: debe ser la del enlace de recuperación.
    const session = await this.getSession();
    if (!isRecoverySession(session)) throw new Error('El enlace no está activo o venció. Solicita uno nuevo.');
    const { data, error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    if (data.user?.id !== session.user.id) throw new Error('Supabase no confirmó el cambio de contraseña. Inténtalo de nuevo.');
    return data.user;
  },

  async consumeRedirectSession() {
    const session = await this.getSession();
    if (window.location.hash.includes('access_token=')) {
      window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.search}`);
    }
    return session;
  },
};

export function subscribeAuth(listener) {
  const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => listener(session, event));
  return () => subscription.unsubscribe();
}
