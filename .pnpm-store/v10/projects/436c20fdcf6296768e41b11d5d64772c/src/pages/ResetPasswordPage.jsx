import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabaseAuth } from '../services/supabaseAuth.js';
import Logo from '../components/Logo.jsx';
import { useAuth } from '../context/useAuth.js';

export default function ResetPasswordPage() {
  const { session } = useAuth();
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState(''); const [error, setError] = useState(''); const [done, setDone] = useState(false); const [loading, setLoading] = useState(false); const submitting = useRef(false);
  const hasRecovery = Boolean(session?.access_token || window.location.hash.includes('access_token='));
  async function submit(event) {
    event.preventDefault(); if (submitting.current) return;
    if (password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.');
    if (password !== confirm) return setError('Las contraseñas no coinciden.');
    submitting.current = true; setLoading(true); setError('');
    try { await supabaseAuth.updatePassword(password); setDone(true); }
    catch (err) { setError(err.message || 'No se pudo actualizar la contraseña.'); }
    finally { submitting.current = false; setLoading(false); }
  }
  return <main className="login-page"><form className="login-card auth-form" onSubmit={submit} noValidate>
    <header className="login-brand"><Logo /><p>Seguridad de cuenta</p></header><div className="login-heading"><h1>Nueva contraseña</h1><p>Elige una contraseña de al menos 8 caracteres.</p></div>
    {!hasRecovery && !done ? <p className="login-error" role="alert">El enlace no está activo o venció. Solicita uno nuevo.</p> : <div className="login-fields"><label htmlFor="new-password">Nueva contraseña</label><input className="auth-text-input" id="new-password" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} /><label htmlFor="new-password-confirm">Confirmar contraseña</label><input className="auth-text-input" id="new-password-confirm" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(event) => setConfirm(event.target.value)} /></div>}
    {error && <p className="login-error" role="alert">{error}</p>}{done && <p className="auth-success" role="status">Tu contraseña se actualizó correctamente.</p>}
    {!done && <button className="login-submit" type="submit" disabled={loading || !hasRecovery}>{loading ? 'Actualizando…' : 'Guardar contraseña'}</button>}<div className="login-links"><Link to="/login">Ir al inicio de sesión</Link></div>
  </form></main>;
}
