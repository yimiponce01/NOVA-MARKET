import { supabase } from './supabaseClient.js';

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
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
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
      const { error } = await supabase.auth.signOut();
      if (error) {
        await supabase.auth.signOut({ scope: 'local' });
        throw error;
      }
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
    const { data, error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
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
