import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPage from '../pages/AdminPage.jsx';

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock('../hooks/useApi.js', () => ({ useApi: () => apiMock, useQuery: vi.fn() }));

describe('exportación de reportes en la consola administrativa', () => {
  beforeEach(() => {
    apiMock.mockReset();
    vi.stubEnv('VITE_FEATURE_REPORT_EXPORT', 'false');
  });

  it('oculta la opción cuando el feature flag está desactivado', () => {
    render(<MemoryRouter><AdminPage section="reports" /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: /exportar csv/i })).not.toBeInTheDocument();
  });

  it('descarga CSV desde el endpoint protegido cuando está habilitado', async () => {
    vi.stubEnv('VITE_FEATURE_REPORT_EXPORT', 'true');
    const blob = new Blob(['a,b']);
    apiMock.mockResolvedValue({ blob, filename: 'reporte-ventas.csv' });
    const createUrl = vi.fn().mockReturnValue('blob:report');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<MemoryRouter><AdminPage section="reports" /></MemoryRouter>);
    fireEvent.click(screen.getAllByRole('button', { name: /exportar csv/i })[0]);
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/reportes/ventas/export', { responseType: 'file' }));
    expect(createUrl).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalled();
    click.mockRestore();
    delete URL.createObjectURL;
  });
});
