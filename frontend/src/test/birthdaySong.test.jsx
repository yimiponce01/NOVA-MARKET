import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BirthdayCelebration, { BIRTHDAY_SONG_URL } from '../components/BirthdayCelebration.jsx';

let audios;
let playImpl;

function installAudio() {
  audios = [];
  playImpl = () => Promise.resolve();
  vi.stubGlobal('Audio', vi.fn(function FakeAudio(src) {
    const audio = {
      src, currentTime: 0, onended: null,
      play: vi.fn(() => playImpl(audio)),
      pause: vi.fn(),
      load: vi.fn(),
      removeAttribute: vi.fn(),
    };
    audios.push(audio);
    return audio;
  }));
}

const songButton = () => screen.getByRole('button', { name: /(Escuchar|Detener) saludo/ });
const renderCelebration = (onClose = vi.fn()) => ({ onClose, ...render(<BirthdayCelebration name="Keiko Sofía Fujimori Higuchi" onClose={onClose} />) });

describe('canción de la felicitación de cumpleaños', () => {
  beforeEach(installAudio);
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('no se reproduce al abrir y usa /audio/cumpleanos.mp3 al pulsar', async () => {
    renderCelebration();
    expect(BIRTHDAY_SONG_URL).toBe('/audio/cumpleanos.mp3');
    expect(audios).toHaveLength(0);
    expect(songButton()).toHaveTextContent('♪ Escuchar saludo');
    expect(songButton()).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(songButton());
    expect(await screen.findByText('♪ Sonando «Cumpleaños feliz»…')).toBeInTheDocument();
    expect(audios).toHaveLength(1);
    expect(audios[0].src).toBe('/audio/cumpleanos.mp3');
    expect(audios[0].play).toHaveBeenCalledTimes(1);
    expect(songButton()).toHaveTextContent('■ Detener saludo');
    expect(songButton()).toHaveClass('is-playing');
    expect(songButton()).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('.birthday-equalizer i')).toHaveLength(3);
  });

  it('un segundo clic mientras suena detiene y reinicia la canción', async () => {
    renderCelebration();
    fireEvent.click(songButton());
    await screen.findByText(/Sonando/);
    audios[0].currentTime = 12;
    fireEvent.click(songButton());
    expect(audios[0].pause).toHaveBeenCalledTimes(1);
    expect(audios[0].currentTime).toBe(0);
    expect(songButton()).toHaveTextContent('♪ Escuchar saludo');
    expect(songButton()).not.toHaveClass('is-playing');
    expect(screen.queryByText(/Sonando/)).not.toBeInTheDocument();

    // Volver a pulsar reutiliza el mismo elemento de audio.
    fireEvent.click(songButton());
    await screen.findByText(/Sonando/);
    expect(audios).toHaveLength(1);
    expect(audios[0].play).toHaveBeenCalledTimes(2);
  });

  it('clics rápidos mientras arranca no inician reproducciones duplicadas', async () => {
    let resolvePlay;
    playImpl = () => new Promise((resolve) => { resolvePlay = resolve; });
    renderCelebration();
    fireEvent.click(songButton());
    expect(screen.getByText('Cargando saludo…')).toBeInTheDocument();
    fireEvent.click(songButton()); // detiene el arranque en curso
    fireEvent.click(songButton()); // nuevo intento: mismo audio
    expect(audios).toHaveLength(1);
    expect(audios[0].play).toHaveBeenCalledTimes(2);
    await act(async () => { resolvePlay(); });
    expect(await screen.findByText(/Sonando/)).toBeInTheDocument();
    expect(audios).toHaveLength(1);
  });

  it('al terminar la canción el botón vuelve a su estado inicial', async () => {
    renderCelebration();
    fireEvent.click(songButton());
    await screen.findByText(/Sonando/);
    act(() => audios[0].onended());
    expect(songButton()).toHaveTextContent('♪ Escuchar saludo');
  });

  it('cerrar la felicitación (botón o Escape) detiene el audio', async () => {
    const { onClose } = renderCelebration();
    fireEvent.click(songButton());
    await screen.findByText(/Sonando/);
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar y continuar con la venta' }));
    expect(audios[0].pause).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    cleanup(); installAudio();
    const escape = renderCelebration();
    fireEvent.click(songButton());
    await screen.findByText(/Sonando/);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(audios[0].pause).toHaveBeenCalled();
    expect(escape.onClose).toHaveBeenCalledTimes(1);
  });

  it('desmontar el componente detiene y libera el audio', async () => {
    const { unmount } = renderCelebration();
    fireEvent.click(songButton());
    await screen.findByText(/Sonando/);
    unmount();
    expect(audios[0].pause).toHaveBeenCalled();
    expect(audios[0].removeAttribute).toHaveBeenCalledWith('src');
    expect(audios[0].onended).toBeNull();
  });

  it('si el navegador no puede reproducir, avisa sin bloquear la venta', async () => {
    playImpl = () => Promise.reject(Object.assign(new Error('not supported'), { name: 'NotSupportedError' }));
    renderCelebration();
    fireEvent.click(songButton());
    expect(await screen.findByText(/No se pudo reproducir el saludo/)).toBeInTheDocument();
    expect(songButton()).toHaveTextContent('♪ Escuchar saludo');
    expect(screen.getByRole('button', { name: 'Cerrar y continuar con la venta' })).toBeEnabled();
  });
});
