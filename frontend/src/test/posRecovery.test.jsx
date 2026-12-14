import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiMock, authMock } = vi.hoisted(() => ({ apiMock: vi.fn(), authMock: { session: { user: { id_usuario: 1 } } } }));
vi.mock('../hooks/useApi.js', () => ({ useApi: () => apiMock }));
vi.mock('../context/useAuth.js', () => ({ useAuth: () => authMock }));

import PosPage from '../pages/PosPage.jsx';

const total = 24.9;
const draft = (overrides = {}) => ({
  id: 71,
  status: 'EN_PROCESO',
  total,
  paid: 0,
  pending: total,
  taxable: 21.1,
  tax: 3.8,
  items: [{ id: 1, productId: 1, nombre: 'Arroz', code: 'A1', quantity: 1, price: total, subtotal: total }],
  receipt: null,
  ...overrides,
});

describe('recuperacion del POS', () => {
  beforeEach(() => {
    localStorage.clear();
    apiMock.mockReset();
    authMock.session.user.id_usuario = 1;
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000071');
  });

  it('recupera una venta pagada pendiente de comprobante sin volver a cobrar ni confirmar', async () => {
    localStorage.setItem('nova-market-pos-active-sale', '71');
    const paidSale = draft({ status: 'PAGADA', paid: total, pending: 0 });
    const receipt = { id_comprobante: 9, type: 'BOLETA', serie: 'B001', numero: '00000009' };
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [];
      if (path === '/ventas/71') return paidSale;
      if (path === '/comprobantes' && options.method === 'POST') return receipt;
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<PosPage />);
    await screen.findByRole('button', { name: /emitir comprobante pendiente/i });
    fireEvent.click(screen.getByRole('button', { name: /emitir comprobante pendiente/i }));
    fireEvent.click(screen.getByRole('button', { name: /emitir comprobante boleta/i }));

    await waitFor(() => expect(localStorage.getItem('nova-market-pos-active-sale')).toBeNull());
    expect(apiMock.mock.calls.some(([path]) => path.endsWith('/pagos'))).toBe(false);
    expect(apiMock.mock.calls.some(([path]) => path.endsWith('/confirmar'))).toBe(false);
    expect(apiMock.mock.calls.filter(([path]) => path === '/comprobantes').length).toBe(1);
    expect(await screen.findByText('Comprobante generado', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getByText('B001-00000009')).toBeInTheDocument();
  });

  it('espera la respuesta del comprobante y anima una sola vez aunque se recupere de nuevo', async () => {
    localStorage.setItem('nova-market-pos-active-sale', '71');
    let resolveReceipt;
    let persistedReceipt = null;
    let productLoads = 0;
    const paidSale = draft({ status: 'PAGADA', paid: total, pending: 0 });
    const receipt = { id_comprobante: 9, type: 'BOLETA', serie: 'B001', numero: '00000009', monto_total: total };
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') {
        productLoads += 1;
        if (productLoads > 1) throw new Error('No se pudo actualizar el catálogo.');
        return [];
      }
      if (path === '/ventas/71') return draft({ receipt: persistedReceipt });
      if (path === '/ventas/71/pagos') return { id: 1 };
      if (path === '/ventas/71/confirmar') return paidSale;
      if (path === '/comprobantes' && options.method === 'POST') {
        return new Promise((resolve) => {
          resolveReceipt = () => {
            persistedReceipt = receipt;
            resolve(receipt);
          };
        });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<PosPage />);
    fireEvent.click(await screen.findByRole('button', { name: /cobrar ahora/i }));
    fireEvent.click(await screen.findByRole('button', { name: /confirmar y emitir boleta/i }));

    await waitFor(() => expect(resolveReceipt).toBeTypeOf('function'));
    const confirmationIndex = apiMock.mock.calls.findIndex(([path]) => path === '/ventas/71/confirmar');
    const receiptIndex = apiMock.mock.calls.findIndex(([path]) => path === '/comprobantes');
    expect(confirmationIndex).toBeGreaterThanOrEqual(0);
    expect(receiptIndex).toBeGreaterThan(confirmationIndex);
    expect(screen.queryByText('Comprobante generado')).not.toBeInTheDocument();

    resolveReceipt();
    expect(await screen.findByText('Comprobante generado', {}, { timeout: 2000 })).toBeInTheDocument();
    await waitFor(() => expect(apiMock.mock.calls.filter(([path]) => path === '/ventas/71').length).toBe(3));
    expect(screen.getAllByText('Comprobante generado')).toHaveLength(1);
    expect(screen.getByText(/24\.90/)).toBeInTheDocument();
  });

  it('conserva la clave de pago tras un error y completa el proceso sin repetir pagos ni efectos', async () => {
    let paid = false;
    let confirmed = false;
    let receipt = null;
    let failedPaymentResponse = false;
    let failedReceiptResponse = false;
    const paymentCalls = [];
    let confirmCalls = 0;
    let receiptCalls = 0;
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [{ id: 1, code: 'A1', name: 'Arroz', price: total, stock: 4, status: 'DISPONIBLE' }];
      if (path === '/ventas' && options.method === 'POST') return draft({ items: [] });
      if (path === '/ventas/71/items') return draft();
      if (path === '/ventas/71/pagos') {
        paymentCalls.push(options.headers['Idempotency-Key']);
        paid = true;
        if (!failedPaymentResponse) {
          failedPaymentResponse = true;
          throw new Error('Respuesta de pago interrumpida');
        }
        return { id: 1 };
      }
      if (path === '/ventas/71/confirmar') {
        confirmCalls += 1;
        confirmed = true;
        return draft({ status: 'PAGADA', paid: total, pending: 0 });
      }
      if (path === '/ventas/71') {
        return draft({ paid: paid ? total : 0, pending: paid ? 0 : total, status: confirmed ? 'PAGADA' : 'EN_PROCESO', receipt });
      }
      if (path === '/comprobantes' && options.method === 'POST') {
        receiptCalls += 1;
        if (!failedReceiptResponse) {
          failedReceiptResponse = true;
          throw new Error('Respuesta de comprobante interrumpida');
        }
        receipt = { id_comprobante: 10, type: 'BOLETA', serie: 'B001', numero: '00000010' };
        return receipt;
      }
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<PosPage />);
    fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Arroz' } });
    fireEvent.click(await screen.findByRole('button', { name: /Arroz/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cobrar ahora/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar y emitir boleta/ }));
    await screen.findByRole('status');
    await waitFor(() => expect(localStorage.getItem('nova-market-pos-payment-71')).toBe('00000000-0000-4000-8000-000000000071'));
    expect(screen.queryByText('Comprobante generado')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirmar y emitir boleta/ }));
    await screen.findByRole('button', { name: /Emitir comprobante pendiente/ });
    expect(screen.queryByText('Comprobante generado')).not.toBeInTheDocument();
    expect(paymentCalls).toHaveLength(1);
    expect(new Set(paymentCalls).size).toBe(1);
    expect(confirmCalls).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: /Emitir comprobante pendiente/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Emitir comprobante boleta/ }));
    await waitFor(() => expect(localStorage.getItem('nova-market-pos-active-sale')).toBeNull());
    expect(localStorage.getItem('nova-market-pos-payment-71')).toBeNull();
    expect(await screen.findByText('Comprobante generado', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getAllByText('Comprobante generado')).toHaveLength(1);
    expect(paymentCalls).toHaveLength(1);
    expect(confirmCalls).toBe(1);
    expect(receiptCalls).toBe(2);
  });

  it('recarga y repite la creación con la misma clave si se perdió la respuesta del servidor', async () => {
    let committedSale = null;
    let createCalls = 0;
    const keys = [];
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [{ id: 1, code: 'A1', name: 'Arroz', price: total, stock: 4, status: 'DISPONIBLE' }];
      if (path === '/ventas' && options.method === 'POST') {
        createCalls += 1;
        keys.push(options.headers['Idempotency-Key']);
        if (!committedSale) {
          committedSale = draft({ id: 88, items: [] });
          throw new Error('Respuesta de creación interrumpida después del commit');
        }
        return committedSale;
      }
      if (path === '/ventas/88/items') return draft({ id: 88 });
      throw new Error(`Unexpected API call: ${path}`);
    });

    const first = render(<PosPage />);
    fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Arroz' } });
    fireEvent.click(await screen.findByRole('button', { name: /Arroz/ }));
    const pendingKey = 'nova-market-pos-pending-creation-1';
    await waitFor(() => expect(localStorage.getItem(pendingKey)).not.toBeNull());
    const saved = JSON.parse(localStorage.getItem(pendingKey));
    first.unmount();
    cleanup();

    render(<PosPage />);
    await waitFor(() => expect(localStorage.getItem('nova-market-pos-active-sale')).toBe('88'));
    expect(createCalls).toBe(2);
    expect(keys).toEqual([saved.idempotencyKey, saved.idempotencyKey]);
    expect(localStorage.getItem(pendingKey)).toBeNull();
  });

  it('no reanuda una solicitud pendiente guardada por otro usuario del navegador', async () => {
    const previousUserKey = 'nova-market-pos-pending-creation-1';
    localStorage.setItem(previousUserKey, JSON.stringify({
      actorId: 1,
      idempotencyKey: '00000000-0000-4000-8000-000000000091',
      cashRegisterId: 1,
    }));
    authMock.session.user.id_usuario = 2;
    apiMock.mockImplementation(async (path) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [];
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<PosPage />);
    await screen.findByText(/Buscar por código o nombre/i);
    expect(apiMock.mock.calls.some(([path]) => path === '/ventas')).toBe(false);
    expect(localStorage.getItem(previousUserKey)).not.toBeNull();
  });

  it('muestra la celebración solo cuando la API confirma y registra el cumpleaños', async () => {
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [];
      if (path === '/clientes/identificar') return {
        status: 'IDENTIFIED', customer: { id: 9, name: 'Ana Pérez', dni: '12345678' }, birthday: true, celebrated: true,
      };
      throw new Error(`Unexpected API call: ${path}`);
    });
    render(<PosPage />);
    await screen.findByText(/Buscar por código o nombre/i);
    fireEvent.change(screen.getByLabelText('DNI del cliente'), { target: { value: '12345678' } });
    fireEvent.click(screen.getByLabelText(/Autorizo consultar el DNI en Scrall/i));
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByRole('heading', { name: '¡FELIZ CUMPLEAÑOS!' })).toBeInTheDocument();
    expect(apiMock.mock.calls.some(([path]) => path === '/ventas' || path.endsWith('/confirmar'))).toBe(false);
  });
});
