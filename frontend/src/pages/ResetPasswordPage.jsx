import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabaseAuth } from '../services/supabaseAuth.js';
import Logo from '../components/Logo.jsx';
import { useAuth } from '../context/useAuth.js';

// Se mira también el mensaje: auth-js no siempre entrega el código de error.
function errorMessage(error) {
  const detail = `${error?.code || ''} ${error?.message || ''}`;
  if (/same_password|different from the old/i.test(detail)) return 'La contraseña nueva debe ser distinta de la anterior.';
  if (/weak_password|password is known|should contain|at least/i.test(detail)) return 'La contraseña es demasiado débil. Usa una más larga o menos común.';
  if (/session_not_found|session_expired|session missing/i.test(detail)) return 'El enlace no está activo o venció. Solicita uno nuevo.';
  return error?.message || 'No se pudo actualizar la contraseña.';
}

export default function ResetPasswordPage() {
  const { recovery, checking } = useAuth();
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState(''); const [error, setError] = useState(''); const [done, setDone] = useState(false); const [loading, setLoading] = useState(false); const submitting = useRef(false);
  async function submit(event) {
    event.preventDefault(); if (submitting.current) return;
    if (password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.');
    if (password !== confirm) return setError('Las contraseñas no coinciden.');
    submitting.current = true; setLoading(true); setError('');
    try {
      await supabaseAuth.updatePassword(password);
      setDone(true);
      // La sesión del enlace ya cumplió su función: se entra con la contraseña nueva.
      await supabaseAuth.signOut().catch(() => {});
    } catch (err) { setError(errorMessage(err)); }
    finally { submitting.current = false; setLoading(false); }
  }
  return <main className="login-page"><form className="login-card auth-form" onSubmit={submit} noValidate>
    <header className="login-brand"><Logo /><p>Seguridad de cuenta</p></header><div className="login-heading"><h1>Nueva contraseña</h1><p>Elige una contraseña de al menos 8 caracteres.</p></div>
    {checking && <p role="status">Verificando el enlace…</p>}
    {!checking && !recovery && !done && !loading && <p className="login-error" role="alert">El enlace no está activo o venció. <Link to="/recuperar-contrasena">Solicita uno nuevo.</Link></p>}
    {recovery && !done && <div className="login-fields"><label htmlFor="new-password">Nueva contraseña</label><input className="auth-text-input" id="new-password" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} /><label htmlFor="new-password-confirm">Confirmar contraseña</label><input className="auth-text-input" id="new-password-confirm" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(event) => setConfirm(event.target.value)} /></div>}
    {error && <p className="login-error" role="alert">{error}</p>}{done && <p className="auth-success" role="status">Tu contraseña se actualizó correctamente. Inicia sesión con la nueva.</p>}
    {!done && <button className="login-submit" type="submit" disabled={loading || !recovery}>{loading ? 'Actualizando…' : 'Guardar contraseña'}</button>}<div className="login-links"><Link to="/login">Ir al inicio de sesión</Link></div>
  </form></main>;
}
