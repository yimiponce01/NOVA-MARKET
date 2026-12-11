import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabaseAuth } from '../services/supabaseAuth.js';
import Logo from '../components/Logo.jsx';

export default function RegisterPage() {
  const [form, setForm] = useState({ name: '', surname: '', email: '', password: '', confirm: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    if (!form.name.trim() || !form.surname.trim() || !/^\S+@\S+\.\S+$/.test(form.email.trim())) return setError('Completa tu nombre, apellido y un correo válido.');
    if (form.password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.');
    if (form.password !== form.confirm) return setError('Las contraseñas no coinciden.');
    submitting.current = true; setLoading(true); setError(''); setMessage('');
    try {
      const result = await supabaseAuth.signUp({ name: form.name.trim(), surname: form.surname.trim(), email: form.email.trim(), password: form.password });
      setMessage(result.session ? 'Tu cuenta está lista.' : 'Te enviamos un correo para confirmar tu cuenta. Confirma la dirección antes de iniciar sesión.');
    } catch (err) { setError(/already registered/i.test(err.message) ? 'Ya existe una cuenta con ese correo.' : err.message || 'No se pudo crear la cuenta.'); }
    finally { submitting.current = false; setLoading(false); }
  }

  return <main className="login-page"><form className="login-card auth-form" onSubmit={submit} noValidate>
    <header className="login-brand"><Logo /><p>Registro de trabajador</p></header>
    <div className="login-heading"><h1>Crear cuenta</h1><p>Tu acceso se crea con el rol de trabajador.</p></div>
    <div className="login-fields">
      <label htmlFor="register-name">Nombre</label><input className="auth-text-input" id="register-name" autoComplete="given-name" maxLength={60} required value={form.name} onChange={set('name')} />
      <label htmlFor="register-surname">Apellido</label><input className="auth-text-input" id="register-surname" autoComplete="family-name" maxLength={60} required value={form.surname} onChange={set('surname')} />
      <label htmlFor="register-email">Correo electrónico</label><input className="auth-text-input" id="register-email" type="email" autoComplete="email" maxLength={100} required value={form.email} onChange={set('email')} />
      <label htmlFor="register-password">Contraseña</label><input className="auth-text-input" id="register-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={8} maxLength={100} required value={form.password} onChange={set('password')} />
      <label htmlFor="register-confirm">Confirmar contraseña</label><input className="auth-text-input" id="register-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={8} maxLength={100} required value={form.confirm} onChange={set('confirm')} />
    </div>
    <label className="auth-check"><input type="checkbox" checked={showPassword} onChange={(event) => setShowPassword(event.target.checked)} /> Mostrar contraseñas</label>
    {error && <p className="login-error" role="alert">{error}</p>}{message && <p className="auth-success" role="status">{message}</p>}
    <button className="login-submit" type="submit" disabled={loading}>{loading ? 'Creando cuenta…' : 'Registrarme'}</button>
    <div className="login-links"><Link to="/login">Ya tengo una cuenta</Link></div>
  </form></main>;
}
