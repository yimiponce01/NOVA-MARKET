import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { canAccess, homeForRole } from '../config/routeAccess.js';

const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json' },
});
const jwt = (sub, exp = Math.floor(Date.now() / 1000) + 3600, email = 'ana@example.test') => {
  const encode = (value) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${encode({ alg: 'ES256', typ: 'JWT' })}.${encode({ sub, aud: 'authenticated', role: 'authenticated', iss: 'https://test-project.supabase.co/auth/v1', exp, email, session_id: `session-${sub}` })}.test-signature`;
};
const testUser = (id = 'auth-user-uuid', email = 'ana@example.test') => ({
  id, aud: 'authenticated', role: 'authenticated', email,
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { nombre: 'Ana', apellido: 'Prueba' },
  identities: [], created_at: new Date().toISOString(),
});
const authSession = (id = 'auth-user-uuid', email = 'ana@example.test') => {
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  return { access_token: jwt(id, expires_at, email), refresh_token: `refresh-${id}`, token_type: 'bearer', expires_in: 3600, expires_at, user: testUser(id, email) };
};
const profile = { id_usuario: 4, nombre: 'Ana', apellido: 'Prueba', correo: 'ana@example.test', usuario: 'ana', rol: 'ADMINISTRADOR', estado: 'ACTIVO' };
const cashierProfile = { ...profile, usuario: 'ana_cajera', rol: 'CAJERO' };
const storageKey = 'sb-test-project-auth-token';

describe('autenticación Supabase de NOVA MARKET', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', '/');
    vi.stubGlobal('fetch', vi.fn());
  });

  it('rechaza una contraseña incorrecta con el error de Supabase', async () => {
    fetch.mockImplementation(() => jsonResponse({ code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400));
    render(<App />);
    // Primero se verifica la sesión guardada; el formulario aparece al confirmar que no hay sesión.
    fireEvent.change(await screen.findByLabelText(/correo electrónico/i), { target: { value: 'ana@example.test' } });
    fireEvent.change(screen.getByLabelText(/^contraseña$/i), { target: { value: 'WrongPass123' } });
    fireEvent.click(screen.getByRole('button', { name: /ingresar al sistema/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos.');
    expect(fetch.mock.calls[0][0]).toContain('/auth/v1/token?grant_type=password');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ email: 'ana@example.test', password: 'WrongPass123' });
  });

  it('inicia sesión con signInWithPassword y envía el access token al backend como Bearer', async () => {
    const activeSession = authSession();
    let bearer;
    fetch.mockImplementation((url, options = {}) => {
      if (String(url).includes('/auth/v1/token?grant_type=password')) return jsonResponse(activeSession);
      if (String(url).endsWith('/api/auth/me')) {
        bearer = options.headers.Authorization;
        return jsonResponse({ success: true, data: profile, message: 'ok' });
      }
      if (String(url).endsWith('/api/inventario?q=')) return jsonResponse({ success: true, data: [{ id: 1, code: 'A1', name: 'Arroz', category: 'Abarrotes', stock: 5, minimumStock: 2, status: 'DISPONIBLE' }] });
      if (String(url).endsWith('/api/productos?q=')) return jsonResponse({ success: true, data: [] });
      if (String(url).endsWith('/api/categorias')) return jsonResponse({ success: true, data: [] });
      return jsonResponse({ success: true, data: [] });
    });
    window.history.pushState({}, '', '/inventario'); render(<App />);
    // Primero se verifica la sesión guardada; el formulario aparece al confirmar que no hay sesión.
    fireEvent.change(await screen.findByLabelText(/correo electrónico/i), { target: { value: 'ana@example.test' } });
    fireEvent.change(screen.getByLabelText(/^contraseña$/i), { target: { value: 'CorrectPass123' } });
    fireEvent.click(screen.getByRole('button', { name: /ingresar al sistema/i }));
    expect(await screen.findByText('Arroz')).toBeInTheDocument();
    expect(fetch.mock.calls[0][0]).toContain('/auth/v1/token?grant_type=password');
    await waitFor(() => expect(bearer).toBe(`Bearer ${activeSession.access_token}`));
    expect(localStorage.getItem(storageKey)).toContain(activeSession.refresh_token);
    const themeToggle = screen.getByRole('switch', { name: 'Activar modo oscuro' });
    fireEvent.click(themeToggle);
    expect(themeToggle).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(localStorage.getItem('nova-market-theme')).toBe('dark');
    fireEvent.click(screen.getByRole('button', { name: /cerrar sesión/i }));
    expect(await screen.findByRole('heading', { name: /bienvenido de nuevo/i })).toBeInTheDocument();
    expect(localStorage.getItem('nova-market-theme')).toBe('dark');
  });

  it('registra sin enviar un rol y solicita confirmar el correo', async () => {
    fetch.mockImplementation(() => jsonResponse({ user: testUser(), session: null }));
    window.history.pushState({}, '', '/registro'); render(<App />);
    fireEvent.change(screen.getByLabelText(/^nombre$/i), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText(/^apellido$/i), { target: { value: 'Prueba' } });
    fireEvent.change(screen.getByLabelText(/correo electrónico/i), { target: { value: 'ana@example.test' } });
    fireEvent.change(screen.getByLabelText(/^contraseña$/i), { target: { value: 'SafePass123' } });
    fireEvent.change(screen.getByLabelText(/confirmar contraseña/i), { target: { value: 'SafePass123' } });
    fireEvent.click(screen.getByRole('button', { name: /registrarme/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/confirma la dirección/i);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(fetch.mock.calls[0][0]).toContain('/auth/v1/signup');
    expect(body.data).toEqual({ nombre: 'Ana', apellido: 'Prueba' });
    expect(body).not.toHaveProperty('role'); expect(body.data).not.toHaveProperty('role');
  });

  it('envía la recuperación a Supabase con la ruta de retorno configurada', async () => {
    fetch.mockImplementation(() => jsonResponse({}));
    window.history.pushState({}, '', '/recuperar-contrasena'); render(<App />);
    fireEvent.change(screen.getByLabelText(/correo electrónico/i), { target: { value: 'ana@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: /enviar enlace/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/recibirás un enlace/i);
    expect(fetch.mock.calls[0][0]).toContain('/auth/v1/recover?redirect_to=');
    expect(decodeURIComponent(fetch.mock.calls[0][0])).toContain('/restablecer-contrasena');
  });

  it('restablece la contraseña usando la sesión de recuperación del cliente Supabase', async () => {
    localStorage.setItem(storageKey, JSON.stringify(authSession()));
    fetch.mockImplementation((url) => String(url).includes('/api/auth/me')
      ? jsonResponse({ success: true, data: profile })
      : jsonResponse({ user: testUser() }));
    window.history.pushState({}, '', '/restablecer-contrasena'); render(<App />);
    fireEvent.change(await screen.findByLabelText(/nueva contraseña/i), { target: { value: 'NewSafePass123' } });
    fireEvent.change(screen.getByLabelText(/confirmar contraseña/i), { target: { value: 'NewSafePass123' } });
    fireEvent.click(screen.getByRole('button', { name: /guardar contraseña/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/actualizó correctamente/i);
    const update = fetch.mock.calls.find(([url]) => String(url).includes('/auth/v1/user'));
    expect(update[1].method).toBe('PUT'); expect(JSON.parse(update[1].body)).toMatchObject({ password: 'NewSafePass123' });
  });

  it('restaura un CAJERO desde Supabase: sin menú de almacén ni administración y sin acceso a inventario', async () => {
    localStorage.setItem(storageKey, JSON.stringify(authSession()));
    fetch.mockImplementation((url) => {
      if (String(url).endsWith('/api/auth/me')) return jsonResponse({ success: true, data: cashierProfile });
      return jsonResponse({ success: true, data: [] });
    });
    window.history.pushState({}, '', '/clientes'); render(<App />);
    expect(await screen.findByRole('link', { name: /punto de venta/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /historial de ventas/i })).toBeInTheDocument();
    for (const name of [/stock disponible/i, /alertas de stock/i, /órdenes y recepción/i, /usuarios y roles/i, /configuración/i, /auditoría/i, /dashboard y reportes/i]) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
    expect(canAccess('CAJERO', '/inventario')).toBe(false);
    expect(canAccess('CAJERO', '/admin/usuarios')).toBe(false);
    expect(homeForRole('TRABAJADOR')).toBe('/403');
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/api/inventario'))).toBe(false);
    // Perfil sin flecha desplegable: avatar, nombre y rol; el cierre de sesión sigue en la barra lateral.
    expect(document.querySelector('.top-user svg')).toBeNull();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument();
  });

  it('el ADMINISTRADOR ve almacén y administración, y puede registrar movimientos y productos', async () => {
    localStorage.setItem(storageKey, JSON.stringify(authSession()));
    fetch.mockImplementation((url) => {
      if (String(url).endsWith('/api/auth/me')) return jsonResponse({ success: true, data: profile });
      if (String(url).endsWith('/api/inventario?q=')) return jsonResponse({ success: true, data: [{ id: 1, code: 'A1', name: 'Arroz', category: 'Abarrotes', stock: 5, minimumStock: 2, status: 'DISPONIBLE' }] });
      return jsonResponse({ success: true, data: [] });
    });
    window.history.pushState({}, '', '/inventario'); render(<App />);
    expect(await screen.findByText('Arroz')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /registrar movimiento/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /nuevo producto/i })).toBeInTheDocument();
    for (const name of [/stock disponible/i, /usuarios y roles/i, /configuración/i, /auditoría/i]) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('link', { name: /punto de venta/i })).not.toBeInTheDocument();
    // Perfil sin flecha desplegable: avatar, nombre y rol; el cierre de sesión sigue en la barra lateral.
    expect(document.querySelector('.top-user svg')).toBeNull();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument();
  });

  it('cierra la sesión Supabase y elimina la sesión persistida', async () => {
    localStorage.setItem(storageKey, JSON.stringify(authSession()));
    fetch.mockImplementation((url) => String(url).includes('/api/auth/me')
      ? jsonResponse({ success: true, data: profile })
      : new Response(null, { status: 204 }));
    window.history.pushState({}, '', '/inventario'); render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /cerrar sesión/i }));
    await waitFor(() => expect(localStorage.getItem(storageKey)).toBeNull());
    expect(await screen.findByRole('heading', { name: /bienvenido de nuevo/i })).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/auth/v1/logout'))).toBe(true);
  });
});
