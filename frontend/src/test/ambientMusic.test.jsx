import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AmbientMusicControl from '../components/AmbientMusicControl.jsx';
import { AmbientMusicProvider } from '../context/AmbientMusicProvider.jsx';
import { useAmbientMusicHold } from '../context/useAmbientMusic.js';

function Hold({ active }) {
  useAmbientMusicHold(active);
  return null;
}

let audios;
let playImpl;

function installAudio() {
  audios = [];
  playImpl = () => Promise.resolve();
  vi.stubGlobal('Audio', vi.fn(function FakeAudio(src) {
    const audio = {
      src,
      volume: 1,
      muted: false,
      loop: false,
      preload: '',
      play: vi.fn(() => playImpl(audio)),
      pause: vi.fn(),
      load: vi.fn(),
      removeAttribute: vi.fn(),
    };
    audios.push(audio);
    return audio;
  }));
}

function MusicHarness({ children = null }) {
  return <AmbientMusicProvider><AmbientMusicControl />{children}</AmbientMusicProvider>;
}

const playButton = () => screen.getByRole('button', {
  name: /^(Reproducir|Pausar) música ambiental$/i,
});

describe('música ambiental', () => {
  beforeEach(installAudio);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('no crea ni reproduce audio al abrir; el primer play usa volumen 15 %', async () => {
    render(<MusicHarness />);
    expect(audios).toHaveLength(0);
    expect(screen.getByRole('slider', { name: 'Volumen de música ambiental' })).toHaveValue('0.15');

    fireEvent.click(playButton());
    expect(await screen.findByText('Música ambiental activa.')).toBeInTheDocument();
    expect(audios).toHaveLength(1);
    expect(audios[0].src).toBe('/audio/ambiente.mp3');
    expect(audios[0].loop).toBe(true);
    expect(audios[0].volume).toBe(0.15);
  });

  it('pausa la reproducción sin crear otro elemento al reanudar', async () => {
    render(<MusicHarness />);
    fireEvent.click(playButton());
    await screen.findByText('Música ambiental activa.');
    fireEvent.click(playButton());
    expect(audios[0].pause).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Música ambiental pausada.')).toBeInTheDocument();

    fireEvent.click(playButton());
    await screen.findByText('Música ambiental activa.');
    expect(audios).toHaveLength(1);
    expect(audios[0].play).toHaveBeenCalledTimes(2);
  });

  it('persiste el volumen y el silencio entre montajes', async () => {
    const view = render(<MusicHarness />);
    fireEvent.change(screen.getByRole('slider', { name: 'Volumen de música ambiental' }), {
      target: { value: '0.42' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Silenciar música ambiental' }));
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem('nova.ambientMusic'))).toEqual({
        enabled: false,
        volume: 0.42,
        muted: true,
      });
    });
    view.unmount();

    render(<MusicHarness />);
    expect(screen.getByRole('slider', { name: 'Volumen de música ambiental' })).toHaveValue('0.42');
    expect(screen.getByRole('button', { name: 'Activar sonido de música ambiental' }))
      .toHaveAttribute('aria-pressed', 'true');
    expect(audios).toHaveLength(0);
  });

  it('reanuda una preferencia activa solo después de la primera interacción', async () => {
    localStorage.setItem('nova.ambientMusic', JSON.stringify({
      enabled: true,
      volume: 0.15,
      muted: false,
    }));
    render(<MusicHarness />);

    expect(audios).toHaveLength(0);
    await act(async () => { fireEvent.pointerDown(document.body); });
    expect(await screen.findByText('Música ambiental activa.')).toBeInTheDocument();
    expect(audios[0].play).toHaveBeenCalledTimes(1);
  });

  it('usa valores iniciales cuando la preferencia guardada no es JSON válido', async () => {
    localStorage.setItem('nova.ambientMusic', '{');
    render(<MusicHarness />);

    expect(screen.getByRole('slider', { name: 'Volumen de música ambiental' })).toHaveValue('0.15');
    expect(audios).toHaveLength(0);
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem('nova.ambientMusic'))).toEqual({
        enabled: false,
        volume: 0.15,
        muted: false,
      });
    });
  });

  it('conserva el mismo audio al cambiar el contenido hijo', async () => {
    const view = render(<MusicHarness><p>Primera pantalla</p></MusicHarness>);
    fireEvent.click(playButton());
    await screen.findByText('Música ambiental activa.');
    const audio = audios[0];

    view.rerender(<MusicHarness><p>Segunda pantalla</p></MusicHarness>);

    expect(screen.getByText('Segunda pantalla')).toBeInTheDocument();
    expect(audios).toHaveLength(1);
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(audio.pause).not.toHaveBeenCalled();
  });

  it('si el navegador bloquea autoplay, reintenta en la primera interacción posterior', async () => {
    playImpl = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }))
      .mockResolvedValueOnce();
    render(<MusicHarness />);
    fireEvent.click(playButton());
    expect(await screen.findByText(/Interactúa con la página/)).toBeInTheDocument();
    expect(audios[0].play).toHaveBeenCalledTimes(1);

    await act(async () => { fireEvent.pointerDown(document.body); });
    expect(await screen.findByText('Música ambiental activa.')).toBeInTheDocument();
    expect(audios[0].play).toHaveBeenCalledTimes(2);
  });

  it('al desmontar pausa y libera el audio', async () => {
    const view = render(<MusicHarness />);
    fireEvent.click(playButton());
    await screen.findByText('Música ambiental activa.');
    view.unmount();

    expect(audios[0].pause).toHaveBeenCalled();
    expect(audios[0].removeAttribute).toHaveBeenCalledWith('src');
    expect(audios[0].load).toHaveBeenCalled();
  });

  it('una celebración pausa la música sin cambiar la preferencia y la reanuda al terminar', async () => {
    const view = render(<MusicHarness><Hold active={false} /></MusicHarness>);
    fireEvent.click(playButton());
    await screen.findByText('Música ambiental activa.');

    view.rerender(<MusicHarness><Hold active /></MusicHarness>);
    expect(await screen.findByText('Música ambiental en pausa durante una celebración.')).toBeInTheDocument();
    expect(audios[0].pause).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('nova.ambientMusic')).enabled).toBe(true);
    // Una interacción durante la celebración no la vuelve a iniciar.
    await act(async () => { fireEvent.pointerDown(document.body); });
    expect(audios[0].play).toHaveBeenCalledTimes(1);

    view.rerender(<MusicHarness><Hold active={false} /></MusicHarness>);
    expect(await screen.findByText('Música ambiental activa.')).toBeInTheDocument();
    expect(audios[0].play).toHaveBeenCalledTimes(2);
    expect(audios).toHaveLength(1);
  });

  it('con varias celebraciones seguidas, reanuda solo al terminar la última', async () => {
    const view = render(<MusicHarness><Hold active={false} /><Hold active={false} /></MusicHarness>);
    fireEvent.click(playButton());
    await screen.findByText('Música ambiental activa.');
    view.rerender(<MusicHarness><Hold active /><Hold active /></MusicHarness>);
    await screen.findByText('Música ambiental en pausa durante una celebración.');
    view.rerender(<MusicHarness><Hold active={false} /><Hold active /></MusicHarness>);
    expect(screen.getByText('Música ambiental en pausa durante una celebración.')).toBeInTheDocument();
    expect(audios[0].play).toHaveBeenCalledTimes(1);
    view.rerender(<MusicHarness><Hold active={false} /><Hold active={false} /></MusicHarness>);
    expect(await screen.findByText('Música ambiental activa.')).toBeInTheDocument();
    expect(audios[0].play).toHaveBeenCalledTimes(2);
  });

  it('si el usuario tenía la música pausada, una celebración no la inicia al terminar', async () => {
    const view = render(<MusicHarness><Hold active={false} /></MusicHarness>);
    fireEvent.click(playButton());
    await screen.findByText('Música ambiental activa.');
    fireEvent.click(playButton());
    await screen.findByText('Música ambiental pausada.');
    view.rerender(<MusicHarness><Hold active /></MusicHarness>);
    view.rerender(<MusicHarness><Hold active={false} /></MusicHarness>);
    expect(screen.getByText('Música ambiental pausada.')).toBeInTheDocument();
    expect(audios[0].play).toHaveBeenCalledTimes(1);
  });

  it('fuera del proveedor la pausa por celebración no hace nada', () => {
    expect(() => render(<Hold active />)).not.toThrow();
  });
});
