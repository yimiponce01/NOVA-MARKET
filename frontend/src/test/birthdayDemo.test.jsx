import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: vi.fn(),
  authMock: { session: { user: { id_usuario: 1 } } },
}));

vi.mock('../hooks/useApi.js', () => ({ useApi: () => apiMock }));
vi.mock('../context/useAuth.js', () => ({ useAuth: () => authMock }));

import PosPage from '../pages/PosPage.jsx';

describe('demostración local del flujo POS de cumpleaños', () => {
  beforeEach(() => {
    localStorage.clear();
    apiMock.mockReset();
    authMock.session.user.id_usuario = 1;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('cliente ficticio local (DNI 76453210): felicitación animada una sola vez con canción a demanda, sin consentimiento ni Scrall', async () => {
    let identificationCount = 0;
    const bodies = [];
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [];
      if (path === '/clientes/identificar') {
        identificationCount += 1;
        bodies.push(options.body);
        return {
          status: 'IDENTIFIED',
          customer: { id: 1, name: 'Cliente Demo Mostrador', dni: '76453210' },
          birthday: true,
          celebrated: identificationCount === 1,
        };
      }
      throw new Error(`Unexpected API call: ${path}`);
    });

    const audios = [];
    vi.stubGlobal('Audio', vi.fn(function FakeAudio(src) {
      const audio = { src, currentTime: 0, play: vi.fn(() => Promise.resolve()), pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn() };
      audios.push(audio);
      return audio;
    }));

    render(<PosPage />);
    await screen.findByText(/Buscar por código o nombre/i);
    fireEvent.change(screen.getByLabelText('DNI del cliente'), { target: { value: '76453210' } });
    // Cliente registrado localmente: no hace falta autorizar la consulta a Scrall.
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));

    expect(await screen.findByRole('heading', { name: '¡FELIZ CUMPLEAÑOS!' })).toBeInTheDocument();
    expect(document.querySelectorAll('.birthday-confetti i')).toHaveLength(44);
    expect(document.querySelectorAll('.birthday-balloons span')).toHaveLength(3);
    expect(screen.getByText('Cliente Demo Mostrador', { selector: '.birthday-name' })).toBeInTheDocument();
    expect(bodies[0]).toEqual({ dni: '76453210', consent: false });
    expect(screen.getByText(/Gracias por celebrar con nosotros/)).toBeInTheDocument();
    expect(audios).toHaveLength(0); // sin reproducción automática

    fireEvent.click(screen.getByRole('button', { name: /Escuchar saludo/i }));
    expect(await screen.findByRole('button', { name: /Detener saludo/i })).toHaveAttribute('aria-pressed', 'true');
    expect(audios).toHaveLength(1);
    expect(audios[0].src).toBe('/audio/cumpleanos.mp3');
    expect(audios[0].play).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Cerrar y continuar con la venta/i }));
    expect(screen.queryByRole('heading', { name: '¡FELIZ CUMPLEAÑOS!' })).not.toBeInTheDocument();
    expect(audios[0].pause).toHaveBeenCalled(); // el audio se detiene al cerrar
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText(/Cliente identificado: Cliente Demo Mostrador\. ¡Hoy es su cumpleaños! Ya fue felicitado hoy\./)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '¡FELIZ CUMPLEAÑOS!' })).not.toBeInTheDocument();
    expect(identificationCount).toBe(2);
    expect(apiMock.mock.calls.some(([path]) => path === '/ventas' || path.endsWith('/confirmar'))).toBe(false);
  });

  it('otro cliente sigue el flujo Scrall: pide autorización y luego identifica', async () => {
    const bodies = [];
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [];
      if (path === '/clientes/identificar') {
        bodies.push(options.body);
        if (!options.body.consent) return { status: 'CONSENT_REQUIRED', message: 'Solicita autorización para consultar y guardar los datos del cliente.', birthday: false, celebrated: false };
        return { status: 'IDENTIFIED', customer: { id: 7, name: 'JOHN SMITH', dni: '33221100' }, birthday: false, celebrated: false };
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    render(<PosPage />);
    await screen.findByText(/Buscar por código o nombre/i);
    fireEvent.change(screen.getByLabelText('DNI del cliente'), { target: { value: '33221100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText(/Solicita autorización/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Autorizo consultar el DNI en Scrall/i));
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText('Cliente identificado: JOHN SMITH.')).toBeInTheDocument();
    expect(bodies).toEqual([{ dni: '33221100', consent: false }, { dni: '33221100', consent: true }]);
    expect(screen.queryByRole('heading', { name: '¡FELIZ CUMPLEAÑOS!' })).not.toBeInTheDocument();
  });

  it('si Scrall no responde, informa y la venta sigue disponible', async () => {
    apiMock.mockImplementation(async (path) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [{ id: 1, name: 'Arroz', code: 'A1', price: 5, stock: 10, status: 'ACTIVO' }];
      if (path === '/clientes/identificar') {
        return { status: 'SCRALL_UNAVAILABLE', message: 'No se pudo consultar el servicio de identidad. Puedes continuar la venta sin registrar al cliente.', birthday: false, celebrated: false };
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    render(<PosPage />);
    await screen.findByText(/Buscar por código o nombre/i);
    fireEvent.change(screen.getByLabelText('DNI del cliente'), { target: { value: '87654321' } });
    fireEvent.click(screen.getByLabelText(/Autorizo consultar el DNI en Scrall/i));
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText(/Puedes continuar la venta sin registrar al cliente/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Escanea o escribe un producto'), { target: { value: 'arr' } });
    expect(screen.getByRole('button', { name: /Arroz/ })).toBeEnabled();
    expect(screen.queryByRole('heading', { name: '¡FELIZ CUMPLEAÑOS!' })).not.toBeInTheDocument();
  });
});
