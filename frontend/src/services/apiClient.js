const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function request(path, { token, body, headers, ...options } = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    // Datos operativos: nunca se reutiliza una respuesta guardada por el navegador.
    cache: 'no-store',
    ...options,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(payload?.message || 'No se pudo completar la operación.', response.status, payload?.code, payload?.details);
  }
  return payload?.data;
}

export async function requestFile(path, { token, headers, ...options } = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      Accept: '*/*',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(payload?.message || 'No se pudo descargar el archivo.', response.status, payload?.code, payload?.details);
  }
  const disposition = response.headers.get('content-disposition') || '';
  const filenameMatch = disposition.match(/filename="?([^";]+)"?/i);
  const candidate = filenameMatch?.[1] || 'reporte.csv';
  const filename = /^[A-Za-z0-9_.-]+$/.test(candidate) ? candidate : 'reporte.csv';
  return { blob: await response.blob(), filename };
}

export const api = {
  health: () => request('/health'),
  me: (token) => request('/auth/me', { token }),
};
