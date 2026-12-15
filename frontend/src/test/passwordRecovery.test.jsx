import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'sb-test-project-auth-token';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const encode = (value) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const user = (id) => ({ id, aud: 'authenticated', role: 'authenticated', email: `${id}@nova.test`, app_metadata: {}, user_metadata: {}, identities: [], created_at: new Date().toISOString() });
const token = (id) => `${encode({ alg: 'ES256', typ: 'JWT' })}.${encode({ sub: id, aud: 'authenticated', exp: exp(), session_id: `s-${id}` })}.sig`;
const session = (id) => ({ access_token: token(id), refresh_token: `r-${id}`, token_type: 'bearer', expires_in: 3600, expires_at: exp(), user: user(id) });
const subject = (options) => JSON.parse(atob(new Headers(options.headers).get('Authorization').split('.')[1])).sub;
const profile = { id_usuario: 1, nombre: 'Ana', apellido: 'Prueba', usuario: 'ana', rol: 'ADMINISTRADOR', estado: 'ACTIVO' };

/** Supabase Auth y backend simulados: la contraseña vive solo en Supabase. */
let passwords;
let linked;
let calls;
async function network(url, options = {}) {
  const href = String(url);
  const method = options.method || 'GET';
  calls.push(`${method} ${href.replace(/^https?:\/\/[^/]+/, '').split('?')[0]}`);
  if (href.includes('/auth/v1/token?grant_type=password')) {
    const { email, password } = JSON.parse(options.body);
    const id = email.split('@')[0];
    return passwords[id] === password ? json(session(id)) : json({ code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
  }
  if (href.includes('/auth/v1/logout')) return new Response(null, { status: 204 });
  if (href.includes('/auth/v1/user')) {
    const id = subject(options);
    if (method === 'PUT') {
      const { password } = JSON.parse(options.body);
      if (password === passwords[id]) return json({ error_code: 'same_password', msg: 'New password should be different from the old password.' }, 422);
      passwords[id] = password;
    }
    return json(user(id));
  }
  if (href.endsWith('/api/auth/me')) {
    return linked.includes(subject(options)) ? json({ success: true, data: profile }) : json({ success: false, message: 'La cuenta no está vinculada a NOVA MARKET.', code: 'PROFILE_NOT_LINKED' }, 403);
  }
  return json({ success: true, data: [] });
}

// El cliente de Supabase lee la URL al crearse: cada prueba abre la página desde cero.
async function open(path) {
  cleanup();
  window.history.pushState({}, '', path);
  vi.resetModules();
  const { default: App } = await import('../App.jsx');
  render(<App />);
}
const recoveryLink = (id) => `/restablecer-contrasena#access_token=${token(id)}&refresh_token=r-${id}&expires_in=3600&expires_at=${exp()}&token_type=bearer&type=recovery`;
async function saveNew(password) {
  fireEvent.change(await screen.findByLabelText(/^nueva contraseña$/i), { target: { value: password } });
  fireEvent.change(screen.getByLabelText(/confirmar contraseña/i), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: /guardar contraseña/i }));
}
async function signIn(id, password) {
  fireEvent.change(await screen.findByLabelText(/correo electrónico/i), { target: { value: `${id}@nova.test` } });
  fireEvent.change(screen.getByLabelText(/^contraseña$/i), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: /ingresar al sistema/i }));
}

describe('recuperación de contraseña', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    passwords = { ana: 'Anterior123', otra: 'OtraClave123' }; linked = ['ana', 'otra']; calls = [];
    vi.stubGlobal('fetch', vi.fn(network));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('guarda la contraseña, cierra la sesión del enlace y entra solo con la nueva', async () => {
    await open(recoveryLink('ana'));
    await saveNew('Nueva12345');
    expect(await screen.findByText(/actualizó correctamente/i)).toBeInTheDocument();
    expect(passwords.ana).toBe('Nueva12345');
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).toBeNull());
    expect(localStorage.getItem('nova-password-recovery')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: /ir al inicio de sesión/i }));
    await signIn('ana', 'Anterior123');
    expect(await screen.findByText('Correo o contraseña incorrectos.')).toBeInTheDocument();
    await signIn('ana', 'Nueva12345');
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  });

  it('una cuenta sin perfil también puede cambiarla y el login explica el motivo real', async () => {
    linked = [];
    await open(recoveryLink('ana'));
    await saveNew('Nueva12345');
    expect(await screen.findByText(/actualizó correctamente/i)).toBeInTheDocument();
    expect(calls).not.toContain('GET /api/auth/me');
    expect(passwords.ana).toBe('Nueva12345');
    fireEvent.click(screen.getByRole('link', { name: /ir al inicio de sesión/i }));
    await signIn('ana', 'Nueva12345');
    expect(await screen.findByText('La cuenta no está vinculada a NOVA MARKET.')).toBeInTheDocument();
  });

  it('un enlace vencido no permite cambiar la contraseña de otra cuenta abierta', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session('otra')));
    await open('/restablecer-contrasena#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
    expect(await screen.findByRole('alert')).toHaveTextContent(/venció/i);
    expect(screen.queryByLabelText(/^nueva contraseña$/i)).not.toBeInTheDocument();
    expect(calls.some((call) => call.startsWith('PUT'))).toBe(false);
    expect(passwords.otra).toBe('OtraClave123');
  });

  it('con otra cuenta abierta, un enlace válido cambia solo la cuenta del enlace', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session('otra')));
    await open(recoveryLink('ana'));
    await saveNew('Nueva12345');
    expect(await screen.findByText(/actualizó correctamente/i)).toBeInTheDocument();
    expect(passwords).toEqual({ ana: 'Nueva12345', otra: 'OtraClave123' });
  });

  it('la sesión del enlace no da acceso a la aplicación, tampoco tras recargar', async () => {
    await open(recoveryLink('ana'));
    await screen.findByLabelText(/^nueva contraseña$/i);
    await open('/dashboard');
    expect(await screen.findByRole('heading', { name: /bienvenido de nuevo/i })).toBeInTheDocument();
    await open('/restablecer-contrasena');
    expect(await screen.findByLabelText(/^nueva contraseña$/i)).toBeInTheDocument();
    expect(calls).not.toContain('GET /api/auth/me');
  });

  it('si Supabase rechaza el cambio se muestra el motivo y no se anuncia éxito', async () => {
    await open(recoveryLink('ana'));
    await saveNew('Anterior123');
    expect(await screen.findByRole('alert')).toHaveTextContent(/distinta de la anterior/i);
    expect(screen.queryByText(/actualizó correctamente/i)).not.toBeInTheDocument();
    await saveNew('Nueva12345');
    expect(await screen.findByText(/actualizó correctamente/i)).toBeInTheDocument();
  });
});
