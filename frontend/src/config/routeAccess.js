/**
 * Roles permitidos por ruta protegida. Única fuente para el enrutador y para
 * decidir a dónde volver después de iniciar sesión. El backend sigue
 * autorizando cada petición; esto solo evita navegar a pantallas prohibidas.
 */
export const ROUTE_ROLES = Object.freeze({
  '/dashboard': ['ADMINISTRADOR'],
  '/pos': ['CAJERO'],
  '/caja': ['CAJERO', 'ADMINISTRADOR'],
  '/comprobantes': ['CAJERO', 'ADMINISTRADOR'],
  '/clientes': ['CAJERO', 'ADMINISTRADOR'],
  '/historial-ventas': ['CAJERO', 'ADMINISTRADOR'],
  '/inventario': ['ADMINISTRADOR', 'LOGISTICA_ALMACEN', 'ENCARGADO_INVENTARIO', 'ASISTENTE_ADMINISTRATIVO', 'TRABAJADOR'],
  '/alertas': ['ADMINISTRADOR', 'LOGISTICA_ALMACEN', 'ENCARGADO_INVENTARIO', 'TRABAJADOR'],
  '/ordenes': ['ADMINISTRADOR', 'LOGISTICA_ALMACEN'],
  '/admin/usuarios': ['ADMINISTRADOR'],
  '/admin/reportes': ['ADMINISTRADOR'],
  '/admin/configuracion': ['ADMINISTRADOR'],
  '/admin/auditoria': ['ADMINISTRADOR'],
});

export function homeForRole(role) {
  if (role === 'CAJERO') return '/pos';
  if (role === 'ADMINISTRADOR') return '/dashboard';
  return '/inventario';
}

export const canAccess = (role, pathname) => Boolean(ROUTE_ROLES[pathname]?.includes(role));

/**
 * Destino tras iniciar sesión: la ruta pedida solo si el rol del usuario que
 * entra puede abrirla (otro usuario pudo haberla dejado en el historial);
 * en otro caso, su pantalla de inicio.
 */
export function destinationAfterLogin(role, requestedPath) {
  return requestedPath && canAccess(role, requestedPath) ? requestedPath : homeForRole(role);
}
