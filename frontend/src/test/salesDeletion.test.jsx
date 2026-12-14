import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { apiMock, authState, notifyMock } = vi.hoisted(() => ({ apiMock: vi.fn(), authState: { role: 'ADMINISTRADOR' }, notifyMock: vi.fn() }));
vi.mock('../hooks/useApi.js', async () => {
  const { useCallback, useEffect, useState } = await import('react');
  return {
    useApi: () => apiMock,
    useQuery: (path) => {
      const [state, setState] = useState({ data: null, loading: true, error: '' });
      const load = useCallback(async () => {
        try { setState({ data: await apiMock(path), loading: false, error: '' }); } catch (error) { setState({ data: null, loading: false, error: error.message }); }
      }, [path]);
      useEffect(() => { load(); }, [load]);
      return { ...state, reload: load };
    },
  };
});
vi.mock('../context/useAuth.js', () => ({ useAuth: () => ({ status: 'authenticated', session: { user: { role: authState.role } } }) }));
vi.mock('../services/dataEvents.js', () => ({ notifyDataChanged: notifyMock, onDataChanged: () => () => {} }));

import SalesHistoryPage from '../pages/SalesHistoryPage.jsx';

class ApiError extends Error { constructor(message, code) { super(message); this.code = code; } }

let deleted;
const row = { id: 42, date: '2026-12-14T15:00:00.000Z', total: 28, status: 'PAGADA', demo: false, items: 2, units: 3, cashier: 'Caja Prueba', paymentMethods: 'EFECTIVO', receipt: { serie: 'B001', numero: '00000042' }, customer: { name: 'Ana Compradora' } };
const detail = (deletion) => ({ id: 42, date: row.date, total: 28, taxable: 23.73, tax: 4.27, status: 'PAGADA', cashier: 'Caja Prueba', cashRegister: 'CAJA-01', customer: { name: 'Ana Compradora', dni: '40000001' }, receipt: { type: 'BOLETA', serie: 'B001', numero: '00000042' }, items: [{ id: 1, nombre: 'Arroz', code: 'A1', quantity: 2, price: 10, subtotal: 20 }], payments: [{ id: 1, method: 'EFECTIVO', monto: 28, status: 'APROBADO' }], ...(deletion ? { deletion } : {}) });
const open = { allowed: true, status: 'PAGADA', secondsLeft: 245 };

function mockApi({ deletion = open, deleteResult } = {}) {
  apiMock.mockImplementation(async (path, options = {}) => {
    if (path.startsWith('/ventas/historial?')) return deleted ? { total: 0, paid: 0, amount: 0, dataset: 'real', rows: [] } : { total: 1, paid: 1, amount: 28, dataset: 'real', rows: [row] };
    if (path === '/ventas/historial/42' && options.method === 'DELETE') {
      if (deleteResult instanceof Error) throw deleteResult;
      deleted = true;
      return { id: 42, status: 'ELIMINADA', restored: [{ productId: 1, quantity: 2, stock: 50 }] };
    }
    if (path === '/ventas/historial/42') return detail(deletion);
    throw new Error(`Unexpected API call: ${path}`);
  });
}

async function openDetail() {
  render(<MemoryRouter><SalesHistoryPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }));
  return screen.findByRole('dialog', { name: 'Venta V-42' });
}
const deleteCalls = () => apiMock.mock.calls.filter(([, options]) => options?.method === 'DELETE');

describe('Eliminar venta (historial del administrador)', () => {
  beforeEach(() => { apiMock.mockReset(); notifyMock.mockReset(); authState.role = 'ADMINISTRADOR'; deleted = false; });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('muestra el botón con el contador regresivo dentro del detalle', async () => {
    mockApi();
    const dialog = await openDetail();
    expect(within(dialog).getByRole('button', { name: /Eliminar venta/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('timer')).toHaveTextContent('04:05');
  });

  it('pide confirmación; cancelar no elimina', async () => {
    mockApi();
    const dialog = await openDetail();
    fireEvent.click(within(dialog).getByRole('button', { name: /Eliminar venta/ }));
    const confirm = within(dialog).getByRole('alertdialog', { name: 'Confirmar eliminación' });
    expect(confirm).toHaveTextContent('¿Eliminar la venta V-42 por');
    expect(confirm).toHaveTextContent(/comprobante y el pago se conservan/);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
    expect(deleteCalls()).toHaveLength(0);
    expect(within(dialog).queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('elimina una sola vez, cierra el detalle, refresca el historial y avisa a panel, reportes y clientes', async () => {
    mockApi();
    const dialog = await openDetail();
    fireEvent.click(within(dialog).getByRole('button', { name: /Eliminar venta/ }));
    const accept = within(dialog).getByRole('button', { name: 'Sí, eliminar venta' });
    fireEvent.click(accept);
    fireEvent.click(accept); // doble clic: no debe repetir la petición
    expect(await screen.findByText(/Venta V-42 eliminada/)).toBeInTheDocument();
    expect(deleteCalls()).toHaveLength(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(notifyMock).toHaveBeenCalledWith('ventas', 'inventario', 'caja', 'clientes', 'alertas');
    expect(await screen.findByText('Sin ventas')).toBeInTheDocument();
  });

  it('el botón desaparece al terminar los 5 minutos y no vuelve', async () => {
    mockApi({ deletion: { ...open, secondsLeft: 2 } });
    const dialog = await openDetail();
    expect(within(dialog).getByRole('timer')).toHaveTextContent('00:02');
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: /Eliminar venta/ })).not.toBeInTheDocument(), { timeout: 4000 });
    expect(within(dialog).queryByRole('timer')).not.toBeInTheDocument();
  });

  it('si el backend rechaza por plazo vencido, muestra el motivo y retira el botón', async () => {
    mockApi({ deleteResult: new ApiError('El plazo de 5 minutos para eliminar la venta ya terminó.', 'SALE_DELETION_EXPIRED') });
    const dialog = await openDetail();
    fireEvent.click(within(dialog).getByRole('button', { name: /Eliminar venta/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar venta' }));
    expect(await within(dialog).findByText(/plazo de 5 minutos/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Eliminar venta/ })).not.toBeInTheDocument();
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('sin botón cuando el plazo ya venció o el usuario es cajero', async () => {
    mockApi({ deletion: { allowed: false, status: 'PAGADA', secondsLeft: 0 } });
    let dialog = await openDetail();
    expect(within(dialog).queryByRole('button', { name: /Eliminar venta/ })).not.toBeInTheDocument();
    cleanup();
    authState.role = 'CAJERO';
    mockApi({ deletion: null });
    dialog = await openDetail();
    expect(within(dialog).queryByRole('button', { name: /Eliminar venta/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('timer')).not.toBeInTheDocument();
  });
});
