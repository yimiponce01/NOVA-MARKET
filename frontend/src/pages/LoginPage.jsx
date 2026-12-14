import { useRef, useState } from 'react';
import { Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';
import Logo from '../components/Logo.jsx';
import { SessionLoading } from '../components/ProtectedRoute.jsx';
import { destinationAfterLogin } from '../config/routeAccess.js';

export default function LoginPage() {
  const { session, status, authError, login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const navigate = useNavigate();
  const location = useLocation();

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting.current) return;
    const emailValue = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(emailValue) || !password) {
      setError('Ingresa un correo electrónico válido y tu contraseña.');
      return;
    }
    submitting.current = true;
    setError('');
    setLoading(true);
    try {
      const result = await login(emailValue, password);
      // La ruta pedida solo se respeta si el rol que entra puede abrirla.
      navigate(destinationAfterLogin(result.user.rol, location.state?.from?.pathname), { replace: true });
    } catch (err) {
      const message = err.message || '';
      setError(/invalid login credentials/i.test(message) ? 'Correo o contraseña incorrectos.' : /email not confirmed/i.test(message) ? 'Confirma tu correo antes de iniciar sesión.' : message || 'No se pudo iniciar sesión. Inténtalo de nuevo.');
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  if (session && !loading) return <Navigate to={destinationAfterLogin(session.user.rol, location.state?.from?.pathname)} replace />;
  // Recarga con una sesión guardada: se espera la verificación en vez de mostrar el formulario.
  if (status === 'checking' && !loading) return <SessionLoading />;
  const shownError = error || (authError?.kind === 'rejected' ? authError.message : '');

  return (
    <main className="login-page">
      <div className="login-orb login-orb-one" aria-hidden="true" />
      <div className="login-orb login-orb-two" aria-hidden="true" />
      <form className="login-card" onSubmit={handleSubmit} noValidate>
        <header className="login-brand"><Logo /><p>Gestión comercial</p></header>
        <div className="login-heading"><h1>Bienvenido de nuevo</h1><p>Ingresa para gestionar tu tienda de forma simple.</p></div>
        <div className="login-fields">
          <label htmlFor="login-email">Correo electrónico</label>
          <div className="login-input-wrap"><Mail aria-hidden="true" /><input id="login-email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck="false" placeholder="Escribe tu correo" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={100} required aria-invalid={Boolean(error)} /></div>
          <label htmlFor="login-password">Contraseña</label>
          <div className="login-input-wrap"><LockKeyhole aria-hidden="true" /><input id="login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Ingresa tu contraseña" value={password} onChange={(event) => setPassword(event.target.value)} maxLength={100} required aria-invalid={Boolean(shownError)} aria-describedby={shownError ? 'login-error' : undefined} /><button className="login-password-toggle" type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showPassword}>{showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></div>
        </div>
        {shownError && <p className="login-error" id="login-error" role="alert">{shownError}</p>}
        <button className="login-submit" type="submit" disabled={loading}>{loading ? <><span className="spinner" aria-hidden="true" />Verificando acceso…</> : 'Ingresar al sistema'}</button>
        <div className="login-links"><Link to="/recuperar-contrasena">¿Olvidaste tu contraseña?</Link><Link to="/registro">¿No tienes una cuenta? Regístrate</Link></div>
        <footer className="login-card-footer">NOVA MARKET · Tienda principal · 2026</footer>
      </form>
      <p className="login-tagline">Tu tienda, conectada.</p>
    </main>
  );
}
