import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CashPage from '../pages/CashPage.jsx';

const { apiMock, queries } = vi.hoisted(() => ({ apiMock: vi.fn(), queries: {} }));
vi.mock('../hooks/useApi.js', () => ({
  useApi: () => apiMock,
  useQuery: (path) => queries[path],
}));
vi.mock('../context/useAuth.js', () => ({ useAuth: () => ({ session: { user: { rol: 'CAJERO' } } }) }));

const query = (data) => ({ data, loading: false, error: '', reload: vi.fn().mockResolvedValue() });

describe('apertura de caja con varias cajas', () => {
  beforeEach(() => {
    apiMock.mockReset();
    queries['/caja/estado'] = query(null);
    queries['/caja/cajas'] = query([
      { id: 1, code: 'CAJA-01', description: 'Caja principal', occupied: true, mine: false },
      { id: 2, code: 'CAJA-02', description: 'Caja secundaria', occupied: false, mine: false },
    ]);
  });

  it('marca la caja ocupada, propone la libre y abre la caja elegida (no un id fijo)', async () => {
    apiMock.mockResolvedValue({ shiftId: 9, cashRegisterId: 2, code: 'CAJA-02' });
    render(<CashPage />);
    expect(screen.getByRole('radio', { name: /CAJA-01/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /CAJA-01/ })).toHaveTextContent('Ocupada');
    expect(screen.getByRole('radio', { name: /CAJA-02/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('heading', { name: 'Abrir CAJA-02' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /abrir caja e iniciar turno/i }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('/caja/apertura', { method: 'POST', body: { cashRegisterId: 2, initialAmount: 200 } }));
    expect(queries['/caja/cajas'].reload).toHaveBeenCalled();
  });

  it('sin cajas libres no permite abrir y lo explica', () => {
    queries['/caja/cajas'] = query([{ id: 1, code: 'CAJA-01', description: 'Caja principal', occupied: true, mine: false }]);
    render(<CashPage />);
    expect(screen.getByText(/todas las cajas tienen un turno abierto/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /abrir caja e iniciar turno/i })).toBeDisabled();
  });

  it('si otra persona ocupa la caja en ese momento, muestra el aviso y refresca las cajas', async () => {
    const error = Object.assign(new Error('La caja CAJA-02 está ocupada por otro turno abierto.'), { code: 'CASH_ALREADY_OPEN' });
    apiMock.mockRejectedValue(error);
    render(<CashPage />);
    fireEvent.click(screen.getByRole('button', { name: /abrir caja e iniciar turno/i }));
    expect(await screen.findByText('La caja CAJA-02 está ocupada por otro turno abierto.')).toBeInTheDocument();
    expect(queries['/caja/cajas'].reload).toHaveBeenCalled();
  });
});
