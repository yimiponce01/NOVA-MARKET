import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Bell, Box, ChevronDown, ClipboardList, History, LayoutDashboard, LogOut, Menu, Moon, ReceiptText, Sun, UserRound,
  Settings, ShoppingCart, Truck, Users, WalletCards, X,
} from 'lucide-react';
import Logo from '../components/Logo.jsx';
import AmbientMusicControl from '../components/AmbientMusicControl.jsx';
import { useAuth } from '../context/useAuth.js';
import { AmbientMusicProvider } from '../context/AmbientMusicProvider.jsx';
import { Badge } from '../components/ui.jsx';

const groups = [
  { label: 'CAJA', roles: ['CAJERO', 'ADMINISTRADOR'], items: [
    ['/pos', 'Punto de venta', ShoppingCart, ['CAJERO']],
    ['/caja', 'Apertura / cierre', WalletCards, ['CAJERO', 'ADMINISTRADOR']],
    ['/comprobantes', 'Comprobantes', ReceiptText, ['CAJERO', 'ADMINISTRADOR']],
    ['/historial-ventas', 'Historial de ventas', History, ['CAJERO', 'ADMINISTRADOR']],
    ['/clientes', 'Clientes', UserRound, ['CAJERO', 'ADMINISTRADOR']],
  ] },
  { label: 'ALMACÉN', roles: ['ADMINISTRADOR', 'LOGISTICA_ALMACEN', 'ENCARGADO_INVENTARIO', 'ASISTENTE_ADMINISTRATIVO', 'TRABAJADOR'], items: [
    ['/inventario', 'Stock disponible', Box, ['ADMINISTRADOR', 'ENCARGADO_INVENTARIO', 'LOGISTICA_ALMACEN', 'ASISTENTE_ADMINISTRATIVO', 'TRABAJADOR']],
    ['/alertas', 'Alertas de stock', Bell, ['ADMINISTRADOR', 'ENCARGADO_INVENTARIO', 'LOGISTICA_ALMACEN', 'TRABAJADOR']],
    ['/ordenes', 'Órdenes y recepción', Truck, ['ADMINISTRADOR', 'LOGISTICA_ALMACEN']],
  ] },
  { label: 'ADMINISTRACIÓN', roles: ['ADMINISTRADOR'], items: [
    ['/dashboard', 'Dashboard y reportes', LayoutDashboard, ['ADMINISTRADOR']],
    ['/admin/usuarios', 'Usuarios y roles', Users, ['ADMINISTRADOR']],
    ['/admin/configuracion', 'Configuración', Settings, ['ADMINISTRADOR']],
    ['/admin/auditoria', 'Auditoría', ClipboardList, ['ADMINISTRADOR']],
  ] },
];

const titles = {
  '/dashboard': 'Dashboard', '/pos': 'Punto de venta', '/caja': 'Apertura y cierre de caja',
  '/comprobantes': 'Comprobantes', '/historial-ventas': 'Historial de ventas', '/clientes': 'Clientes', '/inventario': 'Stock disponible', '/alertas': 'Alertas de stock',
  '/ordenes': 'Órdenes y recepción', '/admin/usuarios': 'Usuarios y roles',
  '/admin/reportes': 'Reportes', '/admin/configuracion': 'Configuración', '/admin/auditoria': 'Auditoría',
};

const THEME_STORAGE_KEY = 'nova-market-theme';

export default function AppShell() {
  const { session, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light');
  const location = useLocation();
  const user = session.user;
  const initials = `${user.nombre?.[0] || ''}${user.apellido?.[0] || ''}`;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    setTheme(nextTheme);
  };

  return <AmbientMusicProvider><div className="app-shell">
    {open && <button className="sidebar-scrim" onClick={() => setOpen(false)} aria-label="Cerrar menú" />}
    <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
      <div className="sidebar-logo">
        <Logo />
        <button
          className="theme-toggle"
          type="button"
          role="switch"
          aria-checked={theme === 'dark'}
          aria-label={`Activar modo ${theme === 'dark' ? 'claro' : 'oscuro'}`}
          title={`Activar modo ${theme === 'dark' ? 'claro' : 'oscuro'}`}
          onClick={toggleTheme}
        >
          <span className="theme-toggle-thumb">{theme === 'dark' ? <Moon /> : <Sun />}</span>
        </button>
        <button className="sidebar-close" onClick={() => setOpen(false)} aria-label="Cerrar menú"><X /></button>
      </div>
      <nav>{groups.map((group) => {
        const items = group.items.filter((item) => item[3].includes(user.rol));
        if (!items.length) return null;
        return <div className="nav-group" key={group.label}><p>{group.label}</p>{items.map(([path, label, Icon]) =>
          <NavLink key={path} to={path} onClick={() => setOpen(false)} className={({ isActive }) => isActive ? 'active' : ''}><Icon /><span>{label}</span></NavLink>)}</div>;
      })}</nav>
      <div className="sidebar-user"><div className="avatar">{initials}</div><div><strong>{user.nombre} {user.apellido}</strong><small>{user.rol.replaceAll('_', ' ')}</small></div><button onClick={logout} aria-label="Cerrar sesión"><LogOut /></button></div>
    </aside>
    <main className="app-main">
      <header className="topbar">
        <div className="topbar-title"><button className="mobile-menu" onClick={() => setOpen(true)}><Menu /></button><div><span>OPERACIONES</span><h1>{titles[location.pathname] || 'NOVA MARKET'}</h1></div></div>
        <div className="topbar-meta"><AmbientMusicControl /><Badge tone="success"><i className="status-dot" />API conectada</Badge><div className="top-user"><div className="avatar">{initials}</div><span><strong>{user.nombre} {user.apellido}</strong><small>{user.rol.replaceAll('_', ' ')}</small></span><ChevronDown /></div></div>
      </header>
      <div className="page-content"><Outlet /></div>
    </main>
  </div></AmbientMusicProvider>;
}
