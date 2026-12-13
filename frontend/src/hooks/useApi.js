import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/useAuth.js';
import { request, requestFile } from '../services/apiClient.js';
import { supabaseAuth } from '../services/supabaseAuth.js';

export function useApi() {
  const { session, logout } = useAuth();
  return useCallback(async (path, options = {}) => {
    try {
      const token = await supabaseAuth.getAccessToken();
      if (options.responseType === 'file') {
        const { responseType, ...fileOptions } = options;
        return await requestFile(path, { ...fileOptions, token });
      }
      return await request(path, { ...options, token });
    } catch (error) {
      if (error.status === 401) logout();
      throw error;
    }
  }, [session?.access_token, logout]);
}

export function useQuery(path, dependencies = []) {
  const api = useApi();
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  const load = useCallback(async () => {
    setState((value) => ({ ...value, loading: true, error: '' }));
    try {
      const data = await api(path);
      setState({ data, loading: false, error: '' });
    } catch (error) {
      setState({ data: null, loading: false, error: error.message });
    }
  }, [api, path]);
  useEffect(() => { load(); }, [load, ...dependencies]);
  return { ...state, reload: load };
}
