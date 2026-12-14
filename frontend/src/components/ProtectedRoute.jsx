import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';

export function SessionLoading() {
  return <div className="app-loading" role="status"><span className="spinner dark" />Validando sesión…</div>;
}

/** No se pudo verificar la sesión (servidor, red o límite de peticiones): no es falta de permisos. */
export function SessionError() {
  const { authError, retry, logout } = useAuth();
  return <main className="standalone-state" role="alert">
    <h1>No se pudo verificar tu sesión</h1>
    <p>{authError?.message || 'Inténtalo de nuevo en unos segundos.'}</p>
    <div className="standalone-actions">
      <button type="button" className="btn btn-primary" onClick={retry}>Reintentar</button>
      <button type="button" className="btn btn-secondary" onClick={logout}>Cerrar sesión</button>
    </div>
  </main>;
}

export default function ProtectedRoute({ children, roles }) {
  const { session, status } = useAuth();
  const location = useLocation();
  // Mientras el backend no confirme identidad y rol no se decide nada: ni acceso ni "no autorizado".
  if (status === 'checking') return <SessionLoading />;
  if (status === 'error') return <SessionError />;
  if (!session) return <Navigate to="/login" replace state={{ from: location }} />;
  if (roles && !roles.includes(session.user.rol)) return <Navigate to="/403" replace />;
  return children;
}
