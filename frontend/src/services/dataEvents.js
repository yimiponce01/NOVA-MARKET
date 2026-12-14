/**
 * Avisos de "los datos cambiaron" para invalidar consultas sin recargar la app.
 * Temas: ventas, inventario, caja, clientes, alertas, ordenes.
 * También se propagan a otras pestañas del mismo navegador (BroadcastChannel).
 * Las pantallas de otros equipos se actualizan con la recarga periódica.
 */
const listeners = new Set();
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('nova-market-data') : null;

function dispatch(topics) {
  for (const listener of listeners) listener(topics);
}

channel?.addEventListener('message', (event) => {
  if (Array.isArray(event.data?.topics)) dispatch(event.data.topics);
});

export function notifyDataChanged(...topics) {
  dispatch(topics);
  channel?.postMessage({ topics });
}

export function onDataChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
