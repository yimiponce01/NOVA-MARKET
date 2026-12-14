import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { useAuth } from './context/useAuth.js';
import ProtectedRoute, { SessionError, SessionLoading } from './components/ProtectedRoute.jsx';
import { ROUTE_ROLES, homeForRole } from './config/routeAccess.js';
import AppShell from './layouts/AppShell.jsx';
import LoginPage from './pages/LoginPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import ForgotPasswordPage from './pages/ForgotPasswordPage.jsx';
import ResetPasswordPage from './pages/ResetPasswordPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import PosPage from './pages/PosPage.jsx';
import CashPage from './pages/CashPage.jsx';
import ReceiptsPage from './pages/ReceiptsPage.jsx';
import CustomersPage from './pages/CustomersPage.jsx';
import SalesHistoryPage from './pages/SalesHistoryPage.jsx';
import InventoryPage from './pages/InventoryPage.jsx';
import AlertsPage from './pages/AlertsPage.jsx';
import OrdersPage from './pages/OrdersPage.jsx';
import AdminPage from './pages/AdminPage.jsx';
import ForbiddenPage from './pages/ForbiddenPage.jsx';

const Guard = ({ roles, children }) => <ProtectedRoute roles={roles}>{children}</ProtectedRoute>;

function HomeRedirect() {
  const { session, status } = useAuth();
  if (status === 'checking') return <SessionLoading />;
  if (status === 'error') return <SessionError />;
  if (!session) return <Navigate to="/login" replace />;
  return <Navigate to={homeForRole(session.user.rol)} replace />;
}

export default function App() {
  return <BrowserRouter><AuthProvider><Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/registro" element={<RegisterPage />} />
    <Route path="/recuperar-contrasena" element={<ForgotPasswordPage />} />
    <Route path="/restablecer-contrasena" element={<ResetPasswordPage />} />
    <Route path="/403" element={<ForbiddenPage />} />
    <Route element={<Guard><AppShell /></Guard>}>
      <Route path="/dashboard" element={<Guard roles={ROUTE_ROLES['/dashboard']}><DashboardPage /></Guard>} />
      <Route path="/pos" element={<Guard roles={ROUTE_ROLES['/pos']}><PosPage /></Guard>} />
      <Route path="/caja" element={<Guard roles={ROUTE_ROLES['/caja']}><CashPage /></Guard>} />
      <Route path="/comprobantes" element={<Guard roles={ROUTE_ROLES['/comprobantes']}><ReceiptsPage /></Guard>} />
      <Route path="/clientes" element={<Guard roles={ROUTE_ROLES['/clientes']}><CustomersPage /></Guard>} />
      <Route path="/historial-ventas" element={<Guard roles={ROUTE_ROLES['/historial-ventas']}><SalesHistoryPage /></Guard>} />
      <Route path="/inventario" element={<Guard roles={ROUTE_ROLES['/inventario']}><InventoryPage /></Guard>} />
      <Route path="/alertas" element={<Guard roles={ROUTE_ROLES['/alertas']}><AlertsPage /></Guard>} />
      <Route path="/ordenes" element={<Guard roles={ROUTE_ROLES['/ordenes']}><OrdersPage /></Guard>} />
      <Route path="/admin/usuarios" element={<Guard roles={ROUTE_ROLES['/admin/usuarios']}><AdminPage section="users" /></Guard>} />
      <Route path="/admin/reportes" element={<Guard roles={ROUTE_ROLES['/admin/reportes']}><AdminPage section="reports" /></Guard>} />
      <Route path="/admin/configuracion" element={<Guard roles={ROUTE_ROLES['/admin/configuracion']}><AdminPage section="config" /></Guard>} />
      <Route path="/admin/auditoria" element={<Guard roles={ROUTE_ROLES['/admin/auditoria']}><AdminPage section="audit" /></Guard>} />
    </Route>
    <Route path="/" element={<HomeRedirect />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes></AuthProvider></BrowserRouter>;
}
