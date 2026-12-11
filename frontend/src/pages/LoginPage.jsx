import { useRef, useState } from 'react';
import { Eye, EyeOff, LockKeyhole, UserRound } from 'lucide-react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Logo from '../components/Logo.jsx';

function dashboardForRole(role) {
  if (role === 'CAJERO') return '/pos';
  if (role === 'ADMINISTRADOR') return '/dashboard';
  return '/inventario';
}

export default function LoginPage() {
  const { session, login } = useAuth();
  const [username, setUsername] = useState('');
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

    const loginValue = username.trim();
    if (loginValue.length < 3 || !password) {
      setError('Ingresa tu usuario o correo y tu contraseña.');
      return;
    }

    submitting.current = true;
    setError('');
    setLoading(true);
    try {
      const result = await login(loginValue, password);
      navigate(location.state?.from?.pathname || dashboardForRole(result.user.rol), { replace: true });
    } catch (err) {
      setError(err.message || 'No se pudo iniciar sesión. Inténtalo de nuevo.');
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  if (session) return <Navigate to={dashboardForRole(session.user.rol)} replace />;

  return (
    <main className="login-page">
      <div className="login-orb login-orb-one" aria-hidden="true" />
      <div className="login-orb login-orb-two" aria-hidden="true" />
      <form className="login-card" onSubmit={handleSubmit} noValidate>
        <header className="login-brand">
          <Logo />
          <p>Gestión comercial</p>
        </header>

        <div className="login-heading">
          <h1>Bienvenido de nuevo</h1>
          <p>Ingresa para gestionar tu tienda de forma simple.</p>
        </div>

        <div className="login-fields">
          <label htmlFor="login-username">Usuario o correo</label>
          <div className="login-input-wrap">
            <UserRound aria-hidden="true" />
            <input
              id="login-username"
              name="login"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck="false"
              placeholder="Escribe tu usuario o correo"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              minLength={3}
              maxLength={100}
              required
              aria-invalid={Boolean(error)}
            />
          </div>

          <label htmlFor="login-password">Contraseña</label>
          <div className="login-input-wrap">
            <LockKeyhole aria-hidden="true" />
            <input
              id="login-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Ingresa tu contraseña"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              maxLength={100}
              required
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'login-error' : undefined}
            />
            <button
              className="login-password-toggle"
              type="button"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          </div>
        </div>

        {error && <p className="login-error" id="login-error" role="alert">{error}</p>}

        <button className="login-submit" type="submit" disabled={loading}>
          {loading ? <><span className="spinner" aria-hidden="true" />Verificando acceso…</> : 'Ingresar al sistema'}
        </button>

        <p className="login-demo-note">Demo local · Datos de ejemplo</p>
        <footer className="login-card-footer">NOVA MARKET · Tienda principal · 2026</footer>
      </form>

      <p className="login-tagline">Tu tienda, conectada.</p>
    </main>
  );
}
