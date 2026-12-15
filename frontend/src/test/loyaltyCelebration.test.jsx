import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { apiMock, authMock } = vi.hoisted(() => ({ apiMock: vi.fn(), authMock: { session: { user: { id_usuario: 1 } } } }));
vi.mock('../hooks/useApi.js', () => ({ useApi: () => apiMock }));
vi.mock('../context/useAuth.js', () => ({ useAuth: () => authMock }));

import LoyaltyCelebration, { LOYALTY_SONG_URL } from '../components/LoyaltyCelebration.jsx';
import { BIRTHDAY_SONG_URL } from '../components/BirthdayCelebration.jsx';
import PosPage from '../pages/PosPage.jsx';

let audios;
let playImpl;
function installAudio() {
  audios = [];
  playImpl = () => Promise.resolve();
  vi.stubGlobal('Audio', vi.fn(function FakeAudio(src) {
    const audio = { src, currentTime: 0, muted: false, loop: false, onended: null, play: vi.fn(() => playImpl(audio)), pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn() };
    audios.push(audio);
    return audio;
  }));
}
const reducedMotion = (reduce) => vi.stubGlobal('matchMedia', vi.fn((query) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })));
const text = (node) => node.textContent.replace(/\s+/g, ' ').trim();

const MILESTONE_500 = { threshold: 500, title: 'Cliente más fiel' };
const loyalty = (overrides = {}) => ({
  purchases: 636, milestone: MILESTONE_500, nextMilestone: { threshold: 1000, title: 'Cliente legendario', remaining: 364 },
  celebrated: true, recognized: true, ...overrides,
});
const christian = { id: 2, name: 'Christian Dominguez Alvarado', dni: '79898999' };

describe('celebración de fidelidad', () => {
  beforeEach(() => { installAudio(); reducedMotion(true); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('muestra trofeo, corona, mensajes, nombre, hito y compras; la música de fidelidad empieza sola', async () => {
    render(<LoyaltyCelebration name="Christian Dominguez Alvarado" purchases={636} milestone={MILESTONE_500} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('¡ERES NUESTRO CLIENTE MÁS FIEL!');
    expect(screen.getByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).toBeInTheDocument();
    expect(screen.getByText('Gracias por tu confianza y por elegirnos en cada compra.')).toBeInTheDocument();
    expect(screen.getByText('Christian Dominguez Alvarado', { selector: '.loyalty-name' })).toBeInTheDocument();
    expect(text(screen.getByText(/^Hito/))).toBe('Hito 500 · Cliente más fiel');
    expect(screen.getByTestId('loyalty-count')).toHaveTextContent('636');
    expect(screen.getByText('636 compras acumuladas')).toBeInTheDocument();
    expect(document.querySelector('.loyalty-trophy')).toHaveTextContent('🏆');
    expect(document.querySelector('.loyalty-crown')).toHaveTextContent('👑');
    expect(document.querySelectorAll('.loyalty-confetti i')).toHaveLength(60);
    expect(document.querySelectorAll('.loyalty-sparkles span').length).toBeGreaterThan(0);

    expect(LOYALTY_SONG_URL).toBe('/audio/fidelidad.mp3');
    expect(LOYALTY_SONG_URL).not.toBe(BIRTHDAY_SONG_URL);
    expect(await screen.findByText('♪ Sonando la música de fidelidad…')).toBeInTheDocument();
    expect(audios).toHaveLength(1);
    expect(audios[0].src).toBe('/audio/fidelidad.mp3');
    expect(audios[0].play).toHaveBeenCalledTimes(1);
  });

  it('el contador de compras se anima hasta el total', async () => {
    reducedMotion(false);
    render(<LoyaltyCelebration name="Mil" purchases={1350} milestone={{ threshold: 1000, title: 'Cliente legendario' }} onClose={vi.fn()} />);
    expect(Number(screen.getByTestId('loyalty-count').textContent.replace(/\D/g, ''))).toBeLessThan(1350);
    await waitFor(() => expect(screen.getByTestId('loyalty-count')).toHaveTextContent('1,350'), { timeout: 3000 });
    expect(text(screen.getByText(/^Hito/))).toBe('Hito 1,000 · Cliente legendario');
  });

  it('silenciar y activar el sonido no reinicia ni duplica la música', async () => {
    render(<LoyaltyCelebration name="Christian" purchases={636} milestone={MILESTONE_500} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Silenciar música/ }));
    expect(audios[0].muted).toBe(true);
    expect(screen.getByText('Música silenciada.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Activar sonido/ }));
    expect(audios[0].muted).toBe(false);
    expect(audios).toHaveLength(1);
    expect(audios[0].play).toHaveBeenCalledTimes(1);
    expect(audios[0].pause).not.toHaveBeenCalled();
  });

  it('cerrar (botón o Escape) detiene la música; desmontar también la libera', async () => {
    const onClose = vi.fn();
    const { unmount } = render(<LoyaltyCelebration name="Christian" purchases={636} milestone={MILESTONE_500} onClose={onClose} />);
    await screen.findByText(/Sonando/);
    audios[0].currentTime = 9;
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar y continuar con la venta' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(audios[0].pause).toHaveBeenCalled();
    expect(audios[0].currentTime).toBe(0);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
    expect(audios[0].removeAttribute).toHaveBeenCalledWith('src');
    expect(audios[0].load).toHaveBeenCalled();
  });

  it('si el navegador bloquea la reproducción automática, ofrece reproducirla con un clic', async () => {
    playImpl = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
    render(<LoyaltyCelebration name="Christian" purchases={636} milestone={MILESTONE_500} onClose={vi.fn()} />);
    expect(await screen.findByText(/El navegador bloqueó la reproducción automática/)).toBeInTheDocument();
    playImpl = () => Promise.resolve();
    fireEvent.click(screen.getByRole('button', { name: /Reproducir música/ }));
    expect(await screen.findByText('♪ Sonando la música de fidelidad…')).toBeInTheDocument();
    expect(audios).toHaveLength(1);
    expect(audios[0].play).toHaveBeenCalledTimes(2);
  });

  it('un error de reproducción no impide continuar con la venta', async () => {
    playImpl = () => Promise.reject(Object.assign(new Error('decode'), { name: 'NotSupportedError' }));
    render(<LoyaltyCelebration name="Christian" purchases={636} milestone={MILESTONE_500} onClose={vi.fn()} />);
    expect(await screen.findByText('No se pudo reproducir la música. Puedes continuar con la venta.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar y continuar con la venta' })).toBeEnabled();
  });
});

describe('POS: «Consultar cliente» decide la celebración (cumpleaños > fidelidad > normal)', () => {
  beforeEach(() => { localStorage.clear(); apiMock.mockReset(); installAudio(); reducedMotion(true); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const mockIdentify = (responses) => {
    const bodies = [];
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [];
      if (path === '/clientes/identificar') { bodies.push(options.body); return responses[Math.min(bodies.length, responses.length) - 1]; }
      throw new Error(`Unexpected API call: ${path}`);
    });
    return bodies;
  };
  const consult = async (dni) => {
    fireEvent.change(await screen.findByLabelText('DNI del cliente'), { target: { value: dni } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
  };

  it('caso 1: cumpleaños con 636 compras → solo la celebración de cumpleaños', async () => {
    mockIdentify([{ status: 'IDENTIFIED', customer: christian, birthday: true, celebrated: true, loyalty: loyalty({ celebrated: false, recognized: false }) }]);
    render(<PosPage />);
    await consult('79898999');
    expect(await screen.findByRole('heading', { name: '¡FELIZ CUMPLEAÑOS!' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).not.toBeInTheDocument();
    expect(audios).toHaveLength(0); // el cumpleaños conserva su canción a demanda
    fireEvent.click(screen.getByRole('button', { name: /Cerrar y continuar con la venta/ }));
    expect(screen.queryByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).not.toBeInTheDocument();
  });

  it('caso 1 (aunque el backend marcara el hito): el día del cumpleaños nunca se muestra fidelidad', async () => {
    mockIdentify([{ status: 'IDENTIFIED', customer: christian, birthday: true, celebrated: false, loyalty: loyalty({ celebrated: true }) }]);
    render(<PosPage />);
    await consult('79898999');
    expect(await screen.findByText(/¡Hoy es su cumpleaños! Ya fue felicitado hoy\./)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('casos 2, 4 y 7: Christian sin cumpleaños con 636 compras → fidelidad una vez; la consulta repetida no la repite', async () => {
    const bodies = mockIdentify([
      { status: 'IDENTIFIED', customer: christian, birthday: false, celebrated: false, loyalty: loyalty() },
      { status: 'IDENTIFIED', customer: christian, birthday: false, celebrated: false, loyalty: loyalty({ celebrated: false }) },
    ]);
    render(<PosPage />);
    await consult('79898999');
    expect(await screen.findByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).toBeInTheDocument();
    expect(screen.getByText('Christian Dominguez Alvarado', { selector: '.loyalty-name' })).toBeInTheDocument();
    expect(text(screen.getByText(/^Hito/))).toBe('Hito 500 · Cliente más fiel');
    expect(screen.queryByRole('heading', { name: '¡FELIZ CUMPLEAÑOS!' })).not.toBeInTheDocument();
    expect(await screen.findByText('♪ Sonando la música de fidelidad…')).toBeInTheDocument();
    expect(audios.map((audio) => audio.src)).toEqual(['/audio/fidelidad.mp3']);
    expect(bodies[0]).toEqual({ dni: '79898999', consent: false });

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar y continuar con la venta' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(audios[0].pause).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText('Cliente identificado: Christian Dominguez Alvarado. Compras acumuladas: 636. Cliente más fiel: reconocimiento ya entregado.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(audios).toHaveLength(1);
  });

  it('caso 3: menos de 500 compras → información normal sin celebración', async () => {
    mockIdentify([{ status: 'IDENTIFIED', customer: { id: 9, name: 'Rosa Normal', dni: '70000499' }, birthday: false, celebrated: false,
      loyalty: { purchases: 499, milestone: null, nextMilestone: { threshold: 500, title: 'Cliente más fiel', remaining: 1 }, celebrated: false, recognized: false } }]);
    render(<PosPage />);
    await consult('70000499');
    expect(await screen.findByText('Cliente identificado: Rosa Normal. Compras acumuladas: 499. Faltan 1 para «Cliente más fiel».')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(audios).toHaveLength(0);
  });

  it('caso 5: 1350 compras → celebra el hito 1000', async () => {
    mockIdentify([{ status: 'IDENTIFIED', customer: { id: 10, name: 'Mil Trescientos', dni: '70001350' }, birthday: false, celebrated: false,
      loyalty: loyalty({ purchases: 1350, milestone: { threshold: 1000, title: 'Cliente legendario' }, nextMilestone: { threshold: 1500, title: 'Cliente de honor', remaining: 150 } }) }]);
    render(<PosPage />);
    await consult('70001350');
    expect(await screen.findByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).toBeInTheDocument();
    expect(text(screen.getByText(/^Hito/))).toBe('Hito 1,000 · Cliente legendario');
    expect(screen.getByTestId('loyalty-count')).toHaveTextContent('1,350');
  });

  it('sin la migración 012 informa el hito sin celebrarlo', async () => {
    mockIdentify([{ status: 'IDENTIFIED', customer: christian, birthday: false, celebrated: false, loyalty: loyalty({ celebrated: false, recognized: false, recognitionUnavailable: true }) }]);
    render(<PosPage />);
    await consult('79898999');
    expect(await screen.findByText(/Alcanzó el hito «Cliente más fiel»; su celebración se activará/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('POS: un nuevo hito tras una compra pagada', () => {
  beforeEach(() => {
    localStorage.clear(); apiMock.mockReset(); installAudio(); reducedMotion(true);
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000099');
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('caso 6: la venta pagada número 1000 lanza la celebración del nuevo hito sin pulsar otro botón', async () => {
    const total = 24.9;
    const draft = (overrides = {}) => ({ id: 81, status: 'EN_PROCESO', total, paid: 0, pending: total, taxable: 21.1, tax: 3.8,
      items: [{ id: 1, productId: 1, nombre: 'Arroz', code: 'A1', quantity: 1, price: total, subtotal: total }], receipt: null, ...overrides });
    const customer = { id: 5, name: 'Casi Mil', dni: '70000999' };
    let paid = false; let confirmed = false;
    const identifyBodies = [];
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [{ id: 1, code: 'A1', name: 'Arroz', price: total, stock: 4, status: 'DISPONIBLE' }];
      if (path === '/clientes/identificar') {
        identifyBodies.push(options.body);
        return confirmed
          ? { status: 'IDENTIFIED', customer, birthday: false, celebrated: false, loyalty: loyalty({ purchases: 1000, milestone: { threshold: 1000, title: 'Cliente legendario' }, celebrated: true }) }
          : { status: 'IDENTIFIED', customer, birthday: false, celebrated: false, loyalty: loyalty({ purchases: 999, celebrated: false }) };
      }
      if (path === '/ventas' && options.method === 'POST') return draft({ items: [] });
      if (path === '/ventas/81/items') return draft();
      if (path === '/ventas/81/pagos') { paid = true; return { id: 1 }; }
      if (path === '/ventas/81/confirmar') { confirmed = true; return draft({ status: 'PAGADA', paid: total, pending: 0, customerId: options.body?.customerId ?? null }); }
      if (path === '/ventas/81') return draft({ paid: paid ? total : 0, pending: paid ? 0 : total, status: confirmed ? 'PAGADA' : 'EN_PROCESO' });
      if (path === '/comprobantes') return { type: 'BOLETA', serie: 'B001', numero: '00000012' };
      throw new Error(`Unexpected API call: ${path}`);
    });
    render(<PosPage />);
    fireEvent.change(await screen.findByLabelText('DNI del cliente'), { target: { value: '70000999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText(/Cliente más fiel: reconocimiento ya entregado/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Arroz' } });
    fireEvent.click(await screen.findByRole('button', { name: /Arroz/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cobrar ahora/ }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /Confirmar y emitir boleta/ })); });

    // Orden sin solapamientos: venta completada -> hito de fidelidad -> tarjeta del comprobante.
    const saleDialog = await screen.findByRole('dialog', { name: /venta completada con éxito/i });
    await waitFor(() => expect(identifyBodies).toHaveLength(2));
    expect(screen.queryByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).not.toBeInTheDocument();
    fireEvent.click(within(saleDialog).getByRole('button', { name: 'Continuar' }));
    expect(await screen.findByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).toBeInTheDocument();
    expect(text(screen.getByText(/^Hito/))).toBe('Hito 1,000 · Cliente legendario');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByText('Comprobante generado')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar y continuar con la venta' }));
    expect(await screen.findAllByText('Comprobante generado')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(identifyBodies).toEqual([{ dni: '70000999', consent: false }, { dni: '70000999', consent: false }]);
    const confirm = apiMock.mock.calls.find(([path]) => path === '/ventas/81/confirmar');
    expect(confirm[1]).toEqual({ method: 'POST', body: { customerId: 5 } });
  });

  // Venta 499 -> 500 con fallos controlados después de que la venta quedó pagada.
  const sale500 = ({ catalogFailsAfterSale = false, confirmResponseLost = false } = {}) => {
    const total = 9.5;
    const receipt = { type: 'BOLETA', serie: 'B001', numero: '00000500' };
    const draft = (overrides = {}) => ({ id: 82, status: 'EN_PROCESO', total, paid: 0, pending: total, taxable: 8.05, tax: 1.45,
      items: [{ id: 1, productId: 1, nombre: 'Aceite', code: 'A2', quantity: 1, price: total, subtotal: total }], receipt: null, ...overrides });
    const customer = { id: 6, name: 'Casi Quinientos', dni: '70000500' };
    const state = { paid: false, confirmed: false, identifyBodies: [] };
    apiMock.mockImplementation(async (path, options = {}) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') {
        if (catalogFailsAfterSale && state.confirmed) throw new Error('Catálogo no disponible');
        return [{ id: 1, code: 'A2', name: 'Aceite', price: total, stock: 4, status: 'DISPONIBLE' }];
      }
      if (path === '/clientes/identificar') {
        state.identifyBodies.push(options.body);
        return state.confirmed
          ? { status: 'IDENTIFIED', customer, birthday: false, celebrated: false, loyalty: loyalty({ purchases: 500, nextMilestone: { threshold: 1000, title: 'Cliente legendario', remaining: 500 }, celebrated: true }) }
          : { status: 'IDENTIFIED', customer, birthday: false, celebrated: false,
            loyalty: { purchases: 499, milestone: null, nextMilestone: { threshold: 500, title: 'Cliente más fiel', remaining: 1 }, celebrated: false, recognized: false } };
      }
      if (path === '/ventas' && options.method === 'POST') return draft({ items: [] });
      if (path === '/ventas/82/items') return draft();
      if (path === '/ventas/82/pagos') { state.paid = true; return { id: 2 }; }
      if (path === '/ventas/82/confirmar') {
        state.confirmed = true;
        if (confirmResponseLost) throw new Error('Se perdió la respuesta');
        return draft({ status: 'PAGADA', paid: total, pending: 0, receipt });
      }
      if (path === '/ventas/82') return state.confirmed
        ? draft({ status: 'PAGADA', paid: total, pending: 0, receipt })
        : draft({ paid: state.paid ? total : 0, pending: state.paid ? 0 : total });
      throw new Error(`Unexpected API call: ${path}`);
    });
    return state;
  };
  const sellTo500 = async () => {
    render(<PosPage />);
    fireEvent.change(await screen.findByLabelText('DNI del cliente'), { target: { value: '70000500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText('Cliente identificado: Casi Quinientos. Compras acumuladas: 499. Faltan 1 para «Cliente más fiel».')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.change(await screen.findByPlaceholderText(/escanea o escribe/i), { target: { value: 'Aceite' } });
    fireEvent.click(await screen.findByRole('button', { name: /Aceite/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cobrar ahora/ }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /Confirmar y emitir boleta/ })); });
    const saleDialog = await screen.findByRole('dialog', { name: /venta completada con éxito/i });
    fireEvent.click(within(saleDialog).getByRole('button', { name: 'Continuar' }));
  };

  it('la compra 500 lanza la celebración aunque falle la recarga del catálogo posterior a la venta', async () => {
    const state = sale500({ catalogFailsAfterSale: true });
    await sellTo500();
    expect(await screen.findByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).toBeInTheDocument();
    expect(text(screen.getByText(/^Hito/))).toBe('Hito 500 · Cliente más fiel');
    expect(audios.map((audio) => audio.src)).toContain('/audio/fidelidad.mp3');
    expect(state.identifyBodies).toEqual([{ dni: '70000500', consent: false }, { dni: '70000500', consent: false }]);
  });

  it('identifica las compras DEMO en el aviso del cliente y en la celebración', async () => {
    let call = 0;
    apiMock.mockImplementation(async (path) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [];
      call += 1;
      const base = { status: 'IDENTIFIED', customer: { id: 57, name: 'Con Ajuste', dni: '70000093' }, birthday: false, celebrated: false };
      return call === 1
        ? { ...base, loyalty: { purchases: 499, registeredPurchases: 93, demoAdjustment: 406, milestone: null, nextMilestone: { threshold: 500, title: 'Cliente más fiel', remaining: 1 }, celebrated: false, recognized: false } }
        : { ...base, loyalty: loyalty({ purchases: 500, registeredPurchases: 94, demoAdjustment: 406, celebrated: true }) };
    });
    render(<PosPage />);
    fireEvent.change(await screen.findByLabelText('DNI del cliente'), { target: { value: '70000093' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText(/Compras acumuladas: 499 \(93 reales \+ 406 DEMO\)\. Faltan 1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText('Incluye 406 compras DEMO (ficticias) y 94 reales.')).toBeInTheDocument();
  });

  it('la compra 500 cuya respuesta se perdió también lanza la celebración al recuperarla', async () => {
    const state = sale500({ confirmResponseLost: true });
    await sellTo500();
    expect(await screen.findByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).toBeInTheDocument();
    expect(state.identifyBodies).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar y continuar con la venta' }));
    expect(await screen.findAllByText('Comprobante generado')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('la celebración de un cliente no aparece al consultar a otro cliente', async () => {
    let call = 0;
    apiMock.mockImplementation(async (path) => {
      if (path === '/caja/estado') return { cashRegisterId: 1 };
      if (path === '/productos') return [];
      if (path === '/clientes/identificar') {
        call += 1;
        return call === 1
          ? { status: 'IDENTIFIED', customer: christian, birthday: false, celebrated: false, loyalty: loyalty() }
          : { status: 'IDENTIFIED', customer: { id: 11, name: 'Otra Clienta', dni: '70000011' }, birthday: false, celebrated: false,
            loyalty: { purchases: 12, milestone: null, nextMilestone: { threshold: 500, title: 'Cliente más fiel', remaining: 488 }, celebrated: false, recognized: false } };
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    render(<PosPage />);
    fireEvent.change(await screen.findByLabelText('DNI del cliente'), { target: { value: '79898999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByRole('heading', { name: '¡ERES NUESTRO CLIENTE MÁS FIEL!' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar y continuar con la venta' }));
    fireEvent.change(screen.getByLabelText('DNI del cliente'), { target: { value: '70000011' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar cliente' }));
    expect(await screen.findByText('Cliente identificado: Otra Clienta. Compras acumuladas: 12. Faltan 488 para «Cliente más fiel».')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(audios).toHaveLength(1);
  });
});
