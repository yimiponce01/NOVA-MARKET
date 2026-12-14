import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: vi.fn(),
  authMock: { session: { user: { id_usuario: 1 } } },
}));

vi.mock('../hooks/useApi.js', () => ({ useApi: () => apiMock }));
vi.mock('../context/useAuth.js', () => ({ useAuth: () => authMock }));

import PosPage from '../pages/PosPage.jsx';
import AmbientMusicControl from '../components/AmbientMusicControl.jsx';
import { AmbientMusicProvider } from '../context/AmbientMusicProvider.jsx';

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

describe('celebración de venta completada', () => {
  beforeEach(() => {
    localStorage.clear();
    apiMock.mockReset();
    authMock.session.user.id_usuario = 1;
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000071');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('muestra celebración con comprobante y total real cuando la venta se completa', async () => {
    let paid = false;
    let confirmed = false;
    const receipt = { id_comprobante: 9, type: 'BOLETA', serie: 'B001', numero: '00000009' };
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [{ id: 1, code: 'A1', name: 'Arroz', price: total, stock: 4, status: 'DISPONIBLE' }];
      if (path === '/ventas' && options.method === 'POST') return draft({ items: [] });
      if (path === '/ventas/71/items') return draft();
      if (path === '/ventas/71/pagos') { paid = true; return { id: 1 }; }
      if (path === '/ventas/71/confirmar') { confirmed = true; return draft({ status: 'PAGADA', paid: total, pending: 0 }); }
      if (path === '/ventas/71') return draft({ paid: paid ? total : 0, pending: paid ? 0 : total, status: confirmed ? 'PAGADA' : 'EN_PROCESO' });
      if (path === '/comprobantes' && options.method === 'POST') return receipt;
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<PosPage />);
    fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Arroz' } });
    fireEvent.click(await screen.findByRole('button', { name: /Arroz/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cobrar ahora/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar y emitir boleta/ }));

    // El POS también anuncia la venta en el aviso (toast): las comprobaciones se acotan al diálogo.
    const dialog = await screen.findByRole('dialog', { name: /venta completada con éxito/i });
    expect(within(dialog).getByText('¡Venta completada con éxito!')).toBeInTheDocument();
    expect(within(dialog).getByText(/B001-00000009/)).toBeInTheDocument();
    expect(within(dialog).getByText(/S\/\s*24\.90/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Continuar' })).toBeInTheDocument();
    expect(document.querySelectorAll('.sale-confetti i')).toHaveLength(36);

    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /venta completada con éxito/i })).not.toBeInTheDocument());
  });

  it('no muestra celebración cuando el pago falla', async () => {
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [{ id: 1, code: 'A1', name: 'Arroz', price: total, stock: 4, status: 'DISPONIBLE' }];
      if (path === '/ventas' && options.method === 'POST') return draft({ items: [] });
      if (path === '/ventas/71/items') return draft();
      if (path === '/ventas/71/pagos') throw new Error('Pago rechazado por el procesador');
      if (path === '/ventas/71') return draft();
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<PosPage />);
    fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Arroz' } });
    fireEvent.click(await screen.findByRole('button', { name: /Arroz/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cobrar ahora/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar y emitir boleta/ }));

    expect(await screen.findByText(/Pago rechazado por el procesador/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /venta completada con éxito/i })).not.toBeInTheDocument();
    expect(screen.queryByText('¡Venta completada con éxito!')).not.toBeInTheDocument();
  });

  it('cierra la celebración con Escape', async () => {
    let paid = false;
    let confirmed = false;
    const receipt = { id_comprobante: 10, type: 'FACTURA', serie: 'F001', numero: '00000010' };
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [{ id: 1, code: 'A1', name: 'Arroz', price: total, stock: 4, status: 'DISPONIBLE' }];
      if (path === '/ventas' && options.method === 'POST') return draft({ items: [] });
      if (path === '/ventas/71/items') return draft();
      if (path === '/ventas/71/pagos') { paid = true; return { id: 1 }; }
      if (path === '/ventas/71/confirmar') { confirmed = true; return draft({ status: 'PAGADA', paid: total, pending: 0 }); }
      if (path === '/ventas/71') return draft({ paid: paid ? total : 0, pending: paid ? 0 : total, status: confirmed ? 'PAGADA' : 'EN_PROCESO' });
      if (path === '/comprobantes' && options.method === 'POST') return receipt;
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<PosPage />);
    fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Arroz' } });
    fireEvent.click(await screen.findByRole('button', { name: /Arroz/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cobrar ahora/ }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'FACTURA' } });
    fireEvent.change(await screen.findByLabelText(/Razón social/i), { target: { value: 'Empresa SAC' } });
    fireEvent.change(screen.getByLabelText(/RUC/i), { target: { value: '20123456789' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar y emitir factura/ }));

    const dialog = await screen.findByRole('dialog', { name: /venta completada con éxito/i });
    expect(within(dialog).getByText(/Factura F001-00000010/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /venta completada con éxito/i })).not.toBeInTheDocument());
  });

  it('pausa la música ambiental durante la celebración y la reanuda al continuar', async () => {
    const audios = [];
    vi.stubGlobal('Audio', vi.fn(function FakeAudio(src) {
      const audio = { src, volume: 1, muted: false, loop: false, preload: '', play: vi.fn(() => Promise.resolve()), pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn() };
      audios.push(audio);
      return audio;
    }));
    let paid = false;
    let confirmed = false;
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [{ id: 1, code: 'A1', name: 'Arroz', price: total, stock: 4, status: 'DISPONIBLE' }];
      if (path === '/ventas' && options.method === 'POST') return draft({ items: [] });
      if (path === '/ventas/71/items') return draft();
      if (path === '/ventas/71/pagos') { paid = true; return { id: 1 }; }
      if (path === '/ventas/71/confirmar') { confirmed = true; return draft({ status: 'PAGADA', paid: total, pending: 0 }); }
      if (path === '/ventas/71') return draft({ paid: paid ? total : 0, pending: paid ? 0 : total, status: confirmed ? 'PAGADA' : 'EN_PROCESO' });
      if (path === '/comprobantes' && options.method === 'POST') return { id_comprobante: 11, type: 'BOLETA', serie: 'B001', numero: '00000011' };
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<AmbientMusicProvider><AmbientMusicControl /><PosPage /></AmbientMusicProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Reproducir música ambiental' }));
    expect(await screen.findByText('Música ambiental activa.')).toBeInTheDocument();

    fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Arroz' } });
    fireEvent.click(await screen.findByRole('button', { name: /Arroz/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cobrar ahora/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar y emitir boleta/ }));

    const dialog = await screen.findByRole('dialog', { name: /venta completada con éxito/i });
    expect(await screen.findByText('Música ambiental en pausa durante una celebración.')).toBeInTheDocument();
    expect(audios[0].pause).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
    expect(await screen.findByText('Música ambiental activa.')).toBeInTheDocument();
    expect(audios[0].play).toHaveBeenCalledTimes(2);
    expect(audios).toHaveLength(1);
  });
});
