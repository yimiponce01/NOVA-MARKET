import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { notifyDataChanged } from '../services/dataEvents.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const jwt = (sub, email) => {
  const encode = (value) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${encode({ alg: 'ES256', typ: 'JWT' })}.${encode({ sub, email, aud: 'authenticated', role: 'authenticated', iss: 'https://test-project.supabase.co/auth/v1', exp: Math.floor(Date.now() / 1000) + 3600, session_id: `s-${sub}` })}.sig`;
};
const ACCOUNTS = {
  'admin@nova.test': { id: 'auth-admin', profile: { id_usuario: 1, nombre: 'Yimi', apellido: 'Admin', usuario: 'yimi', rol: 'ADMINISTRADOR', estado: 'ACTIVO' } },
  'cajero@nova.test': { id: 'auth-cashier', profile: { id_usuario: 2, nombre: 'Demo', apellido: 'Cajero', usuario: 'demo_cajero', rol: 'CAJERO', estado: 'ACTIVO' } },
};
const sessionFor = (email) => {
  const { id } = ACCOUNTS[email];
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  return { access_token: jwt(id, email), refresh_token: `refresh-${id}`, token_type: 'bearer', expires_in: 3600, expires_at, user: { id, aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {}, identities: [], created_at: new Date().toISOString() } };
};
const STORAGE_KEY = 'sb-test-project-auth-token';

let meCalls;
let meResponder;
let dashboard;
let dashboardCalls;

function network() {
  return vi.fn(async (url, options = {}) => {
    const href = String(url);
    if (href.includes('/auth/v1/token?grant_type=password')) return json(sessionFor(JSON.parse(options.body).email));
    if (href.includes('/auth/v1/logout')) return new Response(null, { status: 204 });
    if (href.includes('/auth/v1/user')) return json({});
    if (href.endsWith('/api/auth/me')) {
      meCalls += 1;
      const token = options.headers.Authorization.replace('Bearer ', '');
      const email = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email;
      return meResponder(ACCOUNTS[email].profile);
    }
    if (href.endsWith('/api/dashboard/resumen')) { dashboardCalls += 1; return json({ success: true, data: dashboard }); }
    if (href.endsWith('/api/caja/estado')) return json({ success: true, data: null });
    return json({ success: true, data: [] });
  });
}

async function signIn(email) {
  fireEvent.change(await screen.findByLabelText(/correo electrónico/i), { target: { value: email } });
  fireEvent.change(screen.getByLabelText(/^contraseña$/i), { target: { value: 'Secret123!' } });
  fireEvent.click(screen.getByRole('button', { name: /ingresar al sistema/i }));
}

describe('sesión: inicialización, roles y errores', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', '/');
    meCalls = 0; dashboardCalls = 0;
    meResponder = (profile) => json({ success: true, data: profile });
    dashboard = { salesToday: 100, transactions: 2, openCashRegisters: 1, activeAlerts: 3, salesByHour: [], recentActivity: [] };
    vi.stubGlobal('fetch', network());
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('un cajero que entra después de que un administrador cerró sesión va al POS, no a "Acceso no autorizado"', async () => {
    render(<App />);
    await signIn('admin@nova.test');
    expect(await screen.findByText('Panel de operaciones')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    await signIn('cajero@nova.test');
    await waitFor(() => expect(window.location.pathname).toBe('/pos'));
    expect(screen.queryByText('Acceso no autorizado')).not.toBeInTheDocument();
  });

  it('una sola verificación /auth/me por inicio de sesión y ninguna al volver a la pestaña', async () => {
    render(<App />);
    await signIn('admin@nova.test');
    await screen.findByText('Panel de operaciones');
    expect(meCalls).toBe(1);
    // supabase-js emite SIGNED_IN cada vez que la pestaña vuelve a estar visible.
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(meCalls).toBe(1);
    expect(screen.getByText('Panel de operaciones')).toBeInTheDocument();
  });

  it('al recargar con sesión guardada muestra "Validando sesión" y entra sin pasar por "no autorizado"', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessionFor('admin@nova.test')));
    window.history.pushState({}, '', '/dashboard');
    let release;
    meResponder = (profile) => new Promise((resolve) => { release = () => resolve(json({ success: true, data: profile })); });
    render(<App />);
    expect(await screen.findByText(/Validando sesión/)).toBeInTheDocument();
    expect(screen.queryByText('Acceso no autorizado')).not.toBeInTheDocument();
    await waitFor(() => expect(release).toBeTypeOf('function'));
    await act(async () => { release(); });
    expect(await screen.findByText('Panel de operaciones')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard');
    expect(meCalls).toBe(1);
  });

  it('al recargar, si el backend no puede verificar (429) no lo presenta como falta de permisos y permite reintentar', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessionFor('admin@nova.test')));
    window.history.pushState({}, '', '/dashboard');
    meResponder = () => json({ message: 'Too many requests' }, 429);
    render(<App />);
    expect(await screen.findByText('No se pudo verificar tu sesión')).toBeInTheDocument();
    expect(screen.getByText(/Demasiadas verificaciones/)).toBeInTheDocument();
    expect(screen.queryByText('Acceso no autorizado')).not.toBeInTheDocument();
    expect(screen.queryByText('Panel de operaciones')).not.toBeInTheDocument();
    meResponder = (profile) => json({ success: true, data: profile });
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Panel de operaciones')).toBeInTheDocument();
  });

  it('al iniciar sesión, un fallo del servidor (503) se informa en el formulario sin conceder acceso', async () => {
    meResponder = () => json({ message: 'No se pudo consultar la base de datos de perfiles.', code: 'DATABASE_UNAVAILABLE' }, 503);
    render(<App />);
    await signIn('admin@nova.test');
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo consultar la base de datos de perfiles.');
    expect(screen.queryByText('Acceso no autorizado')).not.toBeInTheDocument();
    expect(screen.queryByText('Panel de operaciones')).not.toBeInTheDocument();
    meResponder = (profile) => json({ success: true, data: profile });
    fireEvent.click(screen.getByRole('button', { name: /ingresar al sistema/i }));
    expect(await screen.findByText('Panel de operaciones')).toBeInTheDocument();
  });

  it('una cuenta sin perfil vinculado informa la causa real y no entra', async () => {
    meResponder = () => json({ message: 'La cuenta no está vinculada a NOVA MARKET.', code: 'PROFILE_NOT_LINKED' }, 403);
    render(<App />);
    await signIn('admin@nova.test');
    expect(await screen.findByRole('alert')).toHaveTextContent('La cuenta no está vinculada a NOVA MARKET.');
    expect(window.location.pathname).not.toBe('/dashboard');
    expect(screen.queryByText('Panel de operaciones')).not.toBeInTheDocument();
  });

  it('un cajero que abre una ruta de administrador sí ve "Acceso no autorizado"', async () => {
    render(<App />);
    await signIn('cajero@nova.test');
    await waitFor(() => expect(window.location.pathname).toBe('/pos'));
    act(() => { window.history.pushState({}, '', '/dashboard'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(await screen.findByText('Acceso no autorizado')).toBeInTheDocument();
    expect(dashboardCalls).toBe(0);
  });

  it('el panel se actualiza en segundo plano cuando se registra una venta, sin pantalla de carga completa', async () => {
    render(<App />);
    await signIn('admin@nova.test');
    expect(await screen.findByText('Panel de operaciones')).toBeInTheDocument();
    expect(screen.getByText(/Actualizado a las/)).toBeInTheDocument();
    const before = dashboardCalls;
    dashboard = { ...dashboard, transactions: 3, salesToday: 150 };
    act(() => { notifyDataChanged('ventas'); });
    expect(screen.queryByText('Cargando información')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('3 transacciones')).toBeInTheDocument());
    expect(dashboardCalls).toBe(before + 1);
    act(() => { notifyDataChanged('clientes'); });
    expect(dashboardCalls).toBe(before + 1);
  });
});
