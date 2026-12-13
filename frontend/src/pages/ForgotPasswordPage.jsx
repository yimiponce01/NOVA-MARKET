import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabaseAuth } from '../services/supabaseAuth.js';
import Logo from '../components/Logo.jsx';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState(''); const [error, setError] = useState(''); const [sent, setSent] = useState(false); const [loading, setLoading] = useState(false); const submitting = useRef(false);
  async function submit(event) {
    event.preventDefault(); if (submitting.current) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Ingresa un correo electrónico válido.');
    submitting.current = true; setLoading(true); setError('');
    try { await supabaseAuth.resetPassword(email.trim()); setSent(true); }
    catch (err) { setError(err.message || 'No se pudo enviar el correo.'); }
    finally { submitting.current = false; setLoading(false); }
  }
  return <main className="login-page"><form className="login-card auth-form" onSubmit={submit} noValidate>
    <header className="login-brand"><Logo /><p>Recuperación de cuenta</p></header><div className="login-heading"><h1>¿Olvidaste tu contraseña?</h1><p>Te enviaremos un enlace para crear una nueva.</p></div>
    <div className="login-fields"><label htmlFor="reset-email">Correo electrónico</label><input className="auth-text-input" id="reset-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></div>
    {error && <p className="login-error" role="alert">{error}</p>}{sent && <p className="auth-success" role="status">Si el correo corresponde a una cuenta, recibirás un enlace para restablecer la contraseña.</p>}
    <button className="login-submit" type="submit" disabled={loading || sent}>{loading ? 'Enviando…' : 'Enviar enlace'}</button><div className="login-links"><Link to="/login">Volver al inicio de sesión</Link></div>
  </form></main>;
}
