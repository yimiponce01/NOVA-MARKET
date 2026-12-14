import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/useAuth.js';
import { request, requestFile } from '../services/apiClient.js';
import { supabaseAuth } from '../services/supabaseAuth.js';
import { onDataChanged } from '../services/dataEvents.js';

/**
 * Cliente autenticado con identidad estable: el token se lee en cada llamada,
 * así que renovar el token o volver a la pestaña no vuelve a lanzar todas las consultas.
 */
export function useApi() {
  const { logout } = useAuth();
  const logoutRef = useRef(logout);
  logoutRef.current = logout;
  return useCallback(async (path, options = {}) => {
    try {
      const token = await supabaseAuth.getAccessToken();
      if (options.responseType === 'file') {
        const { responseType, ...fileOptions } = options;
        return await requestFile(path, { ...fileOptions, token });
      }
      return await request(path, { ...options, token });
    } catch (error) {
      if (error.status === 401) logoutRef.current();
      throw error;
    }
  }, []);
}

const FOCUS_STALE_MS = 30_000;

/**
 * Consulta GET con estados de carga discretos.
 * - loading: primera carga o cambio de ruta/filtros (no hay datos de esta consulta).
 * - refreshing: recarga de la misma consulta conservando los datos visibles.
 * - updatedAt: momento de los datos mostrados; refreshError si la última recarga falló.
 * Opciones: topics (se recarga al recibir notifyDataChanged de esos temas),
 * refreshInterval (ms, solo con la pestaña visible) y refreshOnFocus.
 */
export function useQuery(path, dependencies = [], { topics = [], refreshInterval = 0, refreshOnFocus = false } = {}) {
  const api = useApi();
  const [state, setState] = useState({ data: null, loading: true, refreshing: false, error: '', refreshError: '', updatedAt: null });
  const sequence = useRef(0);
  const loadedPath = useRef(null);
  const updatedAt = useRef(0);

  const load = useCallback(async ({ background = false } = {}) => {
    const id = ++sequence.current;
    const samePath = loadedPath.current === path;
    setState((value) => (background && samePath
      ? { ...value, refreshing: true }
      : { ...value, data: samePath ? value.data : null, loading: !samePath || value.data === null, refreshing: samePath && value.data !== null, error: '' }));
    try {
      const data = await api(path);
      if (id !== sequence.current) return;
      loadedPath.current = path;
      updatedAt.current = Date.now();
      setState({ data, loading: false, refreshing: false, error: '', refreshError: '', updatedAt: new Date(updatedAt.current) });
    } catch (error) {
      if (id !== sequence.current) return;
      setState((value) => (samePath && value.data !== null
        ? { ...value, loading: false, refreshing: false, refreshError: error.message }
        : { data: null, loading: false, refreshing: false, error: error.message, refreshError: '', updatedAt: null }));
    }
  }, [api, path]);

  useEffect(() => { load(); }, [load, ...dependencies]);

  const topicKey = topics.join(',');
  useEffect(() => {
    if (!topicKey) return undefined;
    const wanted = new Set(topicKey.split(','));
    return onDataChanged((changed) => { if (changed.some((topic) => wanted.has(topic))) load({ background: true }); });
  }, [topicKey, load]);

  useEffect(() => {
    if (!refreshInterval) return undefined;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load({ background: true }); }, refreshInterval);
    return () => clearInterval(timer);
  }, [refreshInterval, load]);

  useEffect(() => {
    if (!refreshOnFocus) return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - updatedAt.current > FOCUS_STALE_MS) load({ background: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshOnFocus, load]);

  const reload = useCallback(() => load({ background: true }), [load]);
  return { ...state, reload };
}
