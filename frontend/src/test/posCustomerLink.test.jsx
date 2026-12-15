import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { apiMock, authMock } = vi.hoisted(() => ({ apiMock: vi.fn(), authMock: { session: { user: { id_usuario: 1 } } } }));
vi.mock('../hooks/useApi.js', () => ({ useApi: () => apiMock }));
vi.mock('../context/useAuth.js', () => ({ useAuth: () => authMock }));

import PosPage from '../pages/PosPage.jsx';

const total = 24.9;
const draft = (overrides = {}) => ({
  id: 71, status: 'EN_PROCESO', total, paid: 0, pending: total, taxable: 21.1, tax: 3.8,
  items: [{ id: 1, productId: 1, nombre: 'Arroz', code: 'A1', quantity: 1, price: total, subtotal: total }],
  receipt: null, ...overrides,
});

function mockSaleFlow(confirmOptions) {
  let paid = false;
  let confirmed = false;
  apiMock.mockImplementation(async (path, options = {}) => {
    if (path === '/caja/estado') return { cashRegisterId: 1 };
    if (path === '/productos') return [{ id: 1, code: 'A1', name: 'Arroz', price: total, stock: 4, status: 'DISPONIBLE' }];
    if (path === '/clientes/identificar') return { status: 'IDENTIFIED', customer: { id: 42, name: 'Ana Prueba', dni: '12345678' }, birthday: false, celebrated: false };
    if (path === '/ventas' && options.method === 'POST') return draft({ items: [] });
    if (path === '/ventas/71/items') return draft();
    if (path === '/ventas/71/pagos') { paid = true; return { id: 1 }; }
    if (path === '/ventas/71/confirmar') { confirmOptions.push(options); confirmed = true; return draft({ status: 'PAGADA', paid: total, pending: 0, customerId: options.body?.customerId ?? null }); }
    if (path === '/ventas/71') return draft({ paid: paid ? total : 0, pending: paid ? 0 : total, status: confirmed ? 'PAGADA' : 'EN_PROCESO' });
    if (path === '/comprobantes') { confirmOptions.receipts?.push(options.body); return { type: 'BOLETA', serie: 'B001', numero: '00000011' }; }
    throw new Error(`Unexpected API call: ${path}`);
  });
}

async function sellOneItem() {
  fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Arroz' } });
  fireEvent.click(await screen.findByRole('button', { name: /Arroz/ }));
  fireEvent.click(await screen.findByRole('button', { name: /Cobrar ahora/ }));
}

describe('asociación del cliente identificado con la venta', () => {
  beforeEach(() => {
    localStorage.clear();
    apiMock.mockReset();
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000072');
  });
  afterEach(cleanup);

  it('envía customerId al confirmar cuando el cliente fue identificado por DNI', async () => {
    const confirmOptions = [];
    mockSaleFlow(confirmOptions);
    render(<PosPage />);
    fireEvent.change(await screen.findByLabelText('DNI del cliente'), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    await screen.findByText(/Cliente identificado: Ana Prueba/);
    await sellOneItem();
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar y emitir boleta/ }));
    await waitFor(() => expect(confirmOptions).toHaveLength(1));
    expect(confirmOptions[0]).toEqual({ method: 'POST', body: { customerId: 42 } });
  });

  it('el modal de pago y la boleta usan el nombre y DNI devueltos por «Consultar cliente»', async () => {
    const confirmOptions = []; confirmOptions.receipts = [];
    mockSaleFlow(confirmOptions);
    render(<PosPage />);
    fireEvent.change(await screen.findByLabelText('DNI del cliente'), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    await screen.findByText(/Cliente identificado: Ana Prueba/);
    await sellOneItem();
    expect(await screen.findByLabelText(/Nombre del cliente/)).toHaveValue('Ana Prueba');
    expect(screen.getByLabelText(/DNI \(opcional, 8 dígitos\)/)).toHaveValue('12345678');
    fireEvent.click(screen.getByRole('button', { name: /Confirmar y emitir boleta/ }));
    await waitFor(() => expect(confirmOptions.receipts).toHaveLength(1));
    expect(confirmOptions.receipts[0].client).toMatchObject({ name: 'Ana Prueba', dni: '12345678' });
  });

  it('no envía customerId si el DNI se cambió después de identificar', async () => {
    const confirmOptions = [];
    mockSaleFlow(confirmOptions);
    render(<PosPage />);
    fireEvent.change(await screen.findByLabelText('DNI del cliente'), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    await screen.findByText(/Cliente identificado: Ana Prueba/);
    await sellOneItem();
    fireEvent.change(await screen.findByLabelText(/DNI \(opcional, 8 dígitos\)/), { target: { value: '87654321' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar y emitir boleta/ }));
    await waitFor(() => expect(confirmOptions).toHaveLength(1));
    expect(confirmOptions[0]).toEqual({ method: 'POST' });
  });

  it('sin cliente identificado confirma igual que antes', async () => {
    const confirmOptions = [];
    mockSaleFlow(confirmOptions);
    render(<PosPage />);
    await sellOneItem();
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar y emitir boleta/ }));
    await waitFor(() => expect(confirmOptions).toHaveLength(1));
    expect(confirmOptions[0]).toEqual({ method: 'POST' });
  });
});
