import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useAmbientMusic } from '../context/useAmbientMusic.js';

const statusLabels = {
  idle: 'Música ambiental pausada.',
  playing: 'Música ambiental activa.',
  suspended: 'Música ambiental en pausa durante una celebración.',
  blocked: 'Interactúa con la página para reanudar la música.',
  error: 'No se pudo reproducir la música ambiental.',
};

export default function AmbientMusicControl() {
  const { status, volume, muted, play, pause, setVolume, toggleMuted } = useAmbientMusic();
  const isPlaying = status === 'playing';

  return <div className="ambient-music-control">
    <button
      type="button"
      className="icon-btn ambient-music-button"
      aria-label={isPlaying ? 'Pausar música ambiental' : 'Reproducir música ambiental'}
      aria-pressed={isPlaying}
      onClick={() => isPlaying ? pause() : void play(true)}
    >
      {isPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
    </button>
    <button
      type="button"
      className="icon-btn ambient-music-button"
      aria-label={muted ? 'Activar sonido de música ambiental' : 'Silenciar música ambiental'}
      aria-pressed={muted}
      onClick={toggleMuted}
    >
      {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
    </button>
    <input
      className="ambient-music-volume"
      type="range"
      min="0"
      max="1"
      step="0.01"
      value={volume}
      aria-label="Volumen de música ambiental"
      onChange={(event) => setVolume(event.target.value)}
    />
    <span className="ambient-music-status" role="status" aria-live="polite">
      {statusLabels[status]}
    </span>
  </div>;
}
