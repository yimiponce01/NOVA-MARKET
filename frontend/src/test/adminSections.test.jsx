import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPage from '../pages/AdminPage.jsx';

const { apiMock, reloadMock, queryData } = vi.hoisted(() => ({
  apiMock: vi.fn(),
  reloadMock: vi.fn(),
  queryData: {
    '/configuracion': { IGV: { value: '18' }, SERIE_BOLETA: { value: 'B001' }, NOMBRE_NEGOCIO: { value: 'NOVA MARKET' } },
    '/usuarios': [{ id: 1, username: 'admin', name: 'Ana', surname: 'Prueba', email: 'ana@example.com', role: 'ADMINISTRADOR', status: 'ACTIVO' }],
    '/roles': [{ id: 1, name: 'ADMINISTRADOR' }],
    '/auditoria': [{ id: 1, date: '2026-12-14T15:00:00.000Z', action: 'LOGIN', description: 'Inicio de sesión', username: 'admin' }],
  },
}));
vi.mock('../hooks/useApi.js', () => ({
  useApi: () => apiMock,
  useQuery: (path) => ({ data: queryData[path], loading: false, error: '', reload: reloadMock }),
}));

const renderSection = (section) => render(<MemoryRouter><AdminPage section={section} /></MemoryRouter>);

describe('secciones del administrador', () => {
  beforeEach(() => {
    apiMock.mockReset().mockResolvedValue({});
    reloadMock.mockReset().mockResolvedValue(undefined);
  });

  // Con datos cargados se renderizan también los iconos: uno sin importar deja la página en blanco.
  it('configuración muestra sus paneles, sus iconos y los valores guardados', () => {
    const { container } = renderSection('config');
    ['Operación', 'Información del negocio', 'Respaldos'].forEach((name) => expect(screen.getByRole('heading', { name })).toBeInTheDocument());
    expect(screen.getByLabelText('IGV (%)')).toHaveValue('18');
    expect(screen.getByLabelText('Nombre comercial')).toHaveValue('NOVA MARKET');
    expect(container.querySelectorAll('.settings-grid svg')).toHaveLength(3);
  });

  it('configuración guarda solo los cambios del formulario', async () => {
    renderSection('config');
    fireEvent.change(screen.getByLabelText('Serie boleta'), { target: { value: 'B002' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/configuracion', { method: 'PUT', body: { SERIE_BOLETA: 'B002' } }));
    expect(await screen.findByText('Configuración actualizada.')).toBeInTheDocument();
  });

  it('usuarios muestra la lista y abre el formulario de creación', () => {
    renderSection('users');
    expect(screen.getByText('Ana Prueba')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }));
    expect(screen.getByLabelText('Contraseña inicial')).toBeInTheDocument();
  });

  it('auditoría muestra los eventos registrados', () => {
    renderSection('audit');
    expect(screen.getByText('LOGIN')).toBeInTheDocument();
  });
});
