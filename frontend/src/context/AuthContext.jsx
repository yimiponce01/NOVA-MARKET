import { useEffect, useMemo, useState } from 'react';
import { api } from '../services/apiClient.js';
import { subscribeAuth, supabaseAuth } from '../services/supabaseAuth.js';
import { AuthContext } from './authContext.js';

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let alive = true;
    async function loadProfile(authSession) {
      if (!authSession?.access_token) {
        if (alive) setSession(null);
        return;
      }
      try {
        const profile = await api.me(authSession.access_token);
        if (alive) setSession({ ...authSession, user: profile });
      } catch (error) {
        if (error.status === 401 || error.status === 403) {
          await supabaseAuth.signOut().catch(() => {});
        }
        if (alive) setSession(null);
      }
    }

    const unsubscribe = subscribeAuth((next) => { void loadProfile(next); });
    const redirectSession = supabaseAuth.consumeRedirectSession();
    (redirectSession ? Promise.resolve(redirectSession) : supabaseAuth.getSession())
      .then(loadProfile)
      .finally(() => { if (alive) setChecking(false); });
    return () => { alive = false; unsubscribe(); };
  }, []);

  const value = useMemo(() => ({
    session,
    checking,
    login: async (email, password) => {
      const authSession = await supabaseAuth.signIn(email, password);
      const profile = await api.me(authSession.access_token);
      const result = { ...authSession, user: profile };
      setSession(result);
      return result;
    },
    logout: async () => {
      try { await supabaseAuth.signOut(); } catch { /* Local logout still clears the session when Supabase is unreachable. */ }
      finally { setSession(null); }
    },
  }), [session, checking]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
