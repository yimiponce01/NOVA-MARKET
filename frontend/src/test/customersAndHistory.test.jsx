import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock('../hooks/useApi.js', async () => {
  const { useCallback, useEffect, useState } = await import('react');
  return {
    useApi: () => apiMock,
    // Misma semántica que el hook real: vuelve a consultar cuando cambia la ruta.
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

import CustomersPage from '../pages/CustomersPage.jsx';
import SalesHistoryPage from '../pages/SalesHistoryPage.jsx';

const stats = (purchases, amount, yearPurchases, lastPurchase = '2026-12-12T20:00:00.000Z') => ({ purchases, amount, yearPurchases, lastPurchase, firstPurchase: '2025-03-01T15:00:00.000Z' });
const christian = { id: 7, name: 'Christian Demo', surname: 'Alvarado', fullName: 'Christian Dominguez Alvarado', dni: '79898999', status: 'ACTIVO', demo: true, stats: stats(636, 51234.5, 499) };
const keiko = { id: 1, name: 'Keiko Sofía', surname: 'Fujimori Higuchi', fullName: 'Keiko Sofía Fujimori Higuchi', dni: '76453210', status: 'ACTIVO', demo: false, stats: stats(1, 24.9, 1) };

describe('módulo de clientes', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path.startsWith('/clientes?')) {
        const params = new URLSearchParams(path.split('?')[1]);
        const rows = params.get('dataset') === 'demo' ? [christian] : [keiko, christian];
        return { year: 2026, goal: 500, total: rows.length, limit: 25, offset: 0, rows };
      }
      if (path === '/clientes/7') {
        return { ...christian, birthDate: '1990-05-02', years: [{ year: 2025, purchases: 137, amount: 11000, realPurchases: 0, demoPurchases: 137 }, { year: 2026, purchases: 499, amount: 40234.5, realPurchases: 0, demoPurchases: 499 }], loyalty: { year: 2026, purchases: 499, goal: 500, remaining: 1 }, averageTicket: 80.56 };
      }
      if (path.startsWith('/clientes/7/compras')) {
        const year = new URLSearchParams(path.split('?')[1]).get('year');
        return { total: year === '2025' ? 137 : 636, paid: year === '2025' ? 137 : 636, amount: 100, limit: 25, offset: 0, rows: [{ id: 501, date: '2025-04-01T16:00:00.000Z', total: 42.5, status: 'PAGADA', demo: true, items: 3, units: 5, paymentMethods: 'EFECTIVO', receipt: { serie: 'DEMO', numero: '00000501' } }] };
      }
      if (path === '/clientes' && options.method === 'POST') return { ...keiko, id: 99, years: [], loyalty: { year: 2026, purchases: 0, goal: 500 }, averageTicket: null };
      if (path === '/clientes/99') return { ...keiko, id: 99, years: [{ year: 2026, purchases: 0, amount: 0, realPurchases: 0, demoPurchases: 0 }], loyalty: { year: 2026, purchases: 0, goal: 500 }, averageTicket: null };
      if (path.startsWith('/clientes/99/compras')) return { total: 0, paid: 0, amount: 0, rows: [] };
      throw new Error(`Unexpected API call: ${path}`);
    });
  });
  afterEach(cleanup);

  it('lista clientes con totales, contador anual y marca DEMO; filtra por conjunto', async () => {
    render(<MemoryRouter><CustomersPage /></MemoryRouter>);
    const row = (await screen.findByText('Christian Dominguez Alvarado')).closest('tr');
    expect(within(row).getByText('DEMO')).toBeInTheDocument();
    expect(within(row).getByText('636')).toBeInTheDocument();
    expect(within(row).getByText('499/500')).toBeInTheDocument();
    expect(within(row).getByRole('meter')).toHaveAttribute('aria-valuenow', '499');
    expect(screen.getByText('Compras 2026')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Conjunto de clientes'), { target: { value: 'demo' } });
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/clientes?dataset=demo&sort=name&limit=25&offset=0'));
    await waitFor(() => expect(screen.queryByText('Keiko Sofía Fujimori Higuchi')).not.toBeInTheDocument());
  });

  it('ficha: compras por año, contador que se reinicia y historial filtrable; DEMO sin edición', async () => {
    render(<MemoryRouter><CustomersPage /></MemoryRouter>);
    fireEvent.click(within((await screen.findByText('Christian Dominguez Alvarado')).closest('tr')).getByRole('button', { name: 'Ver ficha' }));
    const years = await screen.findByRole('table', { name: 'Compras por año' });
    expect(within(years).getByText('2025')).toBeInTheDocument();
    expect(within(years).getByText('137')).toBeInTheDocument();
    expect(within(years).getByText('Año en curso')).toBeInTheDocument();
    expect(screen.getByText(/Se reinicia cada 1 de enero/)).toBeInTheDocument();
    expect(screen.getByText(/Cliente ficticio del lote DEMO/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Editar datos/ })).not.toBeInTheDocument();
    expect(await screen.findByText('DEMO-00000501')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Historial'), { target: { value: '2025' } });
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/clientes/7/compras?limit=25&offset=0&year=2025'));
  });

  it('el ajuste DEMO del contador se muestra separado de las compras reales', async () => {
    const adjusted = { ...keiko, id: 57, fullName: 'Cliente Ajustado', stats: { ...stats(93, 921, 499), yearRegisteredPurchases: 93, yearDemoAdjustment: 406 } };
    apiMock.mockImplementation(async (path) => {
      if (path.startsWith('/clientes?')) return { year: 2026, goal: 500, total: 2, rows: [adjusted, keiko] };
      if (path === '/clientes/57') return { ...adjusted, years: [{ year: 2026, purchases: 93, amount: 921, realPurchases: 93, demoPurchases: 0 }], loyalty: { year: 2026, purchases: 499, goal: 500 }, averageTicket: 9.9 };
      return { total: 93, paid: 93, amount: 921, rows: [] };
    });
    render(<MemoryRouter><CustomersPage /></MemoryRouter>);
    const row = (await screen.findByText('Cliente Ajustado')).closest('tr');
    expect(within(row).getByText('499/500')).toBeInTheDocument();
    expect(within(row).getByText('93 reales + 406 DEMO')).toBeInTheDocument();
    expect(screen.getAllByText(/reales \+/)).toHaveLength(1);
    fireEvent.click(within(row).getByRole('button', { name: 'Ver ficha' }));
    expect(await screen.findByText(/incluye 406 compras ficticias de demostración/)).toBeInTheDocument();
    const years = screen.getByRole('table', { name: 'Compras por año' });
    expect(within(years).getByText('93 / 0')).toBeInTheDocument();
  });

  it('registro exige el consentimiento y envía los datos al backend', async () => {
    render(<MemoryRouter><CustomersPage /></MemoryRouter>);
    await screen.findByText('Christian Dominguez Alvarado');
    fireEvent.click(screen.getByRole('button', { name: /Registrar cliente/ }));
    fireEvent.change(screen.getByLabelText('Nombres'), { target: { value: 'Keiko Sofía' } });
    fireEvent.change(screen.getByLabelText('DNI (8 dígitos)'), { target: { value: '76a453210' } });
    const submit = screen.getAllByRole('button', { name: 'Registrar cliente' }).at(-1);
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(submit);
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/clientes', expect.objectContaining({ method: 'POST', body: expect.objectContaining({ name: 'Keiko Sofía', dni: '76453210', consent: true }) })));
  });
});

describe('historial de ventas', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation(async (path) => {
      if (path.startsWith('/ventas/historial?')) {
        const params = new URLSearchParams(path.split('?')[1]);
        const demo = params.get('dataset') !== 'real';
        return { dataset: params.get('dataset'), total: 1, paid: 1, amount: 24.9, rows: [{ id: 12, date: '2026-12-13T21:00:00.000Z', total: 24.9, status: 'PAGADA', demo, cashier: 'Marta López', customer: { id: 7, name: 'Christian Dominguez Alvarado', dni: '79898999' }, items: 1, units: 1, paymentMethods: 'EFECTIVO', receipt: { serie: 'B001', numero: '00000012' } }] };
      }
      if (path === '/ventas/historial/12') return { id: 12, date: '2026-12-13T21:00:00.000Z', status: 'PAGADA', demo: false, cashier: 'Marta López', cashRegister: 'CAJA-01', customer: { id: 7, name: 'Christian Dominguez Alvarado', dni: '79898999' }, total: 24.9, taxable: 21.1, tax: 3.8, receipt: { type: 'BOLETA', serie: 'B001', numero: '00000012' }, items: [{ id: 1, nombre: 'Arroz', code: 'A1', quantity: 1, price: 24.9, subtotal: 24.9 }], payments: [{ id: 3, method: 'EFECTIVO', monto: 24.9, receivedAmount: 30, status: 'APROBADO' }] };
      throw new Error(`Unexpected API call: ${path}`);
    });
  });
  afterEach(cleanup);

  it('consulta las ventas de un cliente desde la ficha y muestra el detalle', async () => {
    render(<MemoryRouter initialEntries={['/historial-ventas?cliente=7&dataset=demo']}><SalesHistoryPage /></MemoryRouter>);
    await screen.findByText('V-12');
    expect(apiMock).toHaveBeenCalledWith('/ventas/historial?limit=50&offset=0&dataset=demo&customerId=7');
    expect(screen.getByText('Datos DEMO')).toBeInTheDocument();
    expect(screen.getByText(/Mostrando las ventas del cliente Christian Dominguez Alvarado/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ver detalle' }));
    const items = await screen.findByRole('table', { name: 'Detalle' });
    expect(within(items).getByText('Arroz')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Pagos' })).getByText('EFECTIVO')).toBeInTheDocument();
  });

  it('por defecto muestra solo ventas reales y aplica filtros de fecha', async () => {
    render(<MemoryRouter initialEntries={['/historial-ventas']}><SalesHistoryPage /></MemoryRouter>);
    await screen.findByText('V-12');
    expect(apiMock).toHaveBeenCalledWith('/ventas/historial?limit=50&offset=0&dataset=real');
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2025-01-01' } });
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/ventas/historial?limit=50&offset=0&from=2025-01-01&dataset=real'));
  });
});
