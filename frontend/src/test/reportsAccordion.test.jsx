import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPage from '../pages/AdminPage.jsx';

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock('../hooks/useApi.js', () => ({ useApi: () => apiMock, useQuery: vi.fn() }));

// 38 filas de ventas y 12 de productos: el backend devuelve la página pedida.
const salesRows = Array.from({ length: 38 }, (_, index) => ({ date: `2026-11-${String((index % 28) + 1).padStart(2, '0')}`, transactions: index + 1, units: 2, total: 10 }));
const productRows = Array.from({ length: 12 }, (_, index) => ({ id: index + 1, product: `Producto ${index + 1}`, units: 1, total: 5 }));

function fakeBackend(path) {
  const [route, search = ''] = path.split('?');
  const params = new URLSearchParams(search);
  const type = route.split('/')[2];
  const all = type === 'productos' ? productRows : salesRows;
  const page = Number(params.get('page') || 1);
  const pageSize = Number(params.get('pageSize') || 5);
  const total = all.length;
  const offset = (page - 1) * pageSize;
  return Promise.resolve({
    type, generatedAt: '2026-12-14T15:00:00.000Z',
    filters: { from: params.get('from'), to: params.get('to') },
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize), from: offset + 1, to: Math.min(offset + pageSize, total) },
    totals: { total: total * (type === 'productos' ? 5 : 10) },
    rows: all.slice(offset, offset + pageSize),
  });
}

const renderReports = () => render(<MemoryRouter><AdminPage section="reports" /></MemoryRouter>);
const item = (type) => document.querySelector(`[data-report="${type}"]`);
const toggles = () => screen.getAllByRole('button', { expanded: undefined }).filter((button) => button.hasAttribute('aria-expanded'));
const bodyRows = (type) => within(item(type)).getAllByRole('row').filter((row) => row.closest('tbody'));

describe('reportes: acordeón exclusivo con paginación', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation(fakeBackend);
    vi.stubEnv('VITE_FEATURE_REPORT_EXPORT', 'true');
  });

  it('al entrar, los cuatro reportes están contraídos y conservan título, descripción y botón', () => {
    renderReports();
    expect(toggles()).toHaveLength(4);
    toggles().forEach((toggle) => expect(toggle).toHaveAttribute('aria-expanded', 'false'));
    ['Reporte de ventas', 'Reporte de productos', 'Reporte de inventario', 'Reporte de caja'].forEach((name) => expect(screen.getByText(name)).toBeInTheDocument());
    expect(screen.getAllByRole('button', { name: 'Generar reporte' })).toHaveLength(4);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    // El panel de análisis carga sus datos; los cuatro reportes no piden nada hasta generarse.
    expect(apiMock.mock.calls.filter(([path]) => /^\/reportes\/(ventas|productos|inventario|caja)/.test(path))).toHaveLength(0);
  });

  it('solo un reporte queda abierto: abrir otro contrae el anterior', async () => {
    renderReports();
    fireEvent.click(within(item('ventas')).getByRole('button', { name: 'Generar reporte' }));
    await waitFor(() => expect(bodyRows('ventas')).toHaveLength(5));
    expect(toggles().filter((toggle) => toggle.getAttribute('aria-expanded') === 'true')).toHaveLength(1);

    fireEvent.click(within(item('productos')).getByRole('button', { name: 'Generar reporte' }));
    await waitFor(() => expect(bodyRows('productos')).toHaveLength(5));
    expect(within(item('ventas')).queryByRole('table')).not.toBeInTheDocument();
    expect(toggles().filter((toggle) => toggle.getAttribute('aria-expanded') === 'true')).toHaveLength(1);

    // Abrir inventario desde su cabecera también contrae productos.
    fireEvent.click(within(item('inventario')).getByRole('button', { expanded: false }));
    expect(within(item('productos')).queryByRole('table')).not.toBeInTheDocument();
    expect(toggles().filter((toggle) => toggle.getAttribute('aria-expanded') === 'true')).toHaveLength(1);
  });

  it('muestra 5 registros al inicio, permite 10 y 30, y avanza y retrocede con rangos correctos', async () => {
    renderReports();
    fireEvent.click(within(item('ventas')).getByRole('button', { name: 'Generar reporte' }));
    await screen.findByText('Mostrando 1–5 de 38 registros');
    expect(apiMock).toHaveBeenLastCalledWith('/reportes/ventas?page=1&pageSize=5');
    expect(screen.getByRole('button', { name: /anterior/i })).toBeDisabled();

    const select = screen.getByRole('combobox', { name: 'Registros por página' });
    expect([...select.options].map((option) => option.value)).toEqual(['5', '10', '30']);
    fireEvent.change(select, { target: { value: '10' } });
    await screen.findByText('Mostrando 1–10 de 38 registros');
    expect(apiMock).toHaveBeenLastCalledWith('/reportes/ventas?page=1&pageSize=10&historial=false');
    expect(bodyRows('ventas')).toHaveLength(10);

    fireEvent.click(screen.getByRole('button', { name: /siguiente/i }));
    await screen.findByText('Mostrando 11–20 de 38 registros');
    expect(screen.getByText('Página 2 de 4')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /anterior/i }));
    await screen.findByText('Mostrando 1–10 de 38 registros');

    fireEvent.change(select, { target: { value: '30' } });
    await screen.findByText('Mostrando 1–30 de 38 registros');
    fireEvent.click(screen.getByRole('button', { name: /siguiente/i }));
    await screen.findByText('Mostrando 31–38 de 38 registros');
    expect(bodyRows('ventas')).toHaveLength(8);
    expect(screen.getByRole('button', { name: /siguiente/i })).toBeDisabled();
    // Los totales corresponden al conjunto completo, no a la página.
    expect(within(item('ventas')).getByText('Totales')).toBeInTheDocument();
  });

  it('los filtros se mantienen al cambiar de página y la exportación pide el conjunto completo filtrado', async () => {
    renderReports();
    fireEvent.click(within(item('ventas')).getByRole('button', { expanded: false }));
    fireEvent.change(within(item('ventas')).getByLabelText('Desde'), { target: { value: '2026-11-01' } });
    fireEvent.change(within(item('ventas')).getByLabelText('Hasta'), { target: { value: '2026-11-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
    await screen.findByText('Mostrando 1–5 de 38 registros');
    expect(apiMock).toHaveBeenLastCalledWith('/reportes/ventas?page=1&pageSize=5&from=2026-11-01&to=2026-11-30');
    fireEvent.click(screen.getByRole('button', { name: /siguiente/i }));
    await screen.findByText('Mostrando 6–10 de 38 registros');
    expect(apiMock).toHaveBeenLastCalledWith('/reportes/ventas?page=2&pageSize=5&from=2026-11-01&to=2026-11-30&historial=false');

    apiMock.mockResolvedValueOnce({ blob: new Blob(['a']), filename: 'reporte-ventas.csv' });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn().mockReturnValue('blob:r') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(within(item('ventas')).getByRole('button', { name: /exportar csv/i }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/reportes/ventas/export?from=2026-11-01&to=2026-11-30', { responseType: 'file' }));
    click.mockRestore();
  });

  it('cada reporte conserva su propia paginación y no mezcla registros', async () => {
    renderReports();
    fireEvent.click(within(item('ventas')).getByRole('button', { name: 'Generar reporte' }));
    await screen.findByText('Mostrando 1–5 de 38 registros');
    fireEvent.click(screen.getByRole('button', { name: /siguiente/i }));
    await screen.findByText('Mostrando 6–10 de 38 registros');

    fireEvent.click(within(item('productos')).getByRole('button', { name: 'Generar reporte' }));
    await screen.findByText('Mostrando 1–5 de 12 registros');
    expect(within(item('productos')).getByText('Producto 1')).toBeInTheDocument();

    // Al volver a ventas (desde la cabecera), conserva su página 2 sin pedir datos de nuevo.
    const calls = apiMock.mock.calls.length;
    fireEvent.click(within(item('ventas')).getByRole('button', { expanded: false }));
    expect(screen.getByText('Mostrando 6–10 de 38 registros')).toBeInTheDocument();
    expect(within(item('ventas')).queryByText('Producto 1')).not.toBeInTheDocument();
    expect(apiMock.mock.calls.length).toBe(calls);
  });
});
