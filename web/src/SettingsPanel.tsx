import { useEffect, useState } from 'react';
import type { Intensity, Level, Settings, Topic, TutorStatus } from '../../shared/tutor';
import { getSettings, saveSettings } from './api';

const TOPICS: [Topic, string][] = [
  ['free', 'Charla libre'],
  ['job-interview', 'Entrevista de trabajo'],
  ['travel', 'Viajes'],
  ['restaurant', 'Restaurante'],
  ['meeting', 'Reunión'],
  ['doctor', 'Médico'],
];
const INTENSITIES: [Intensity, string][] = [
  ['al-momento', 'Al momento'],
  ['al-terminar', 'Al terminar el tema'],
  ['solo-resumen', 'Solo en el resumen'],
];

export function SettingsPanel({ tutor, onSaved }: { tutor: TutorStatus | null; onSaved?: (s: Settings) => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    getSettings().then((s) => {
      setSettings(s);
      onSaved?.(s);
    }, (e: Error) => setError(e.message));
  }, []);

  if (!settings) return error ? <p className="banner error" role="alert">{error}</p> : null;

  function change(patch: Partial<Settings>) {
    // Read the stored values again: the models screen may have changed the chosen models.
    getSettings()
      .then((stored) => saveSettings({ ...stored, ...patch }))
      .then((saved) => {
        setSettings(saved);
        onSaved?.(saved);
        setError('');
      }, (e: Error) => setError(e.message));
    setSettings({ ...settings!, ...patch });
  }

  return (
    <details className="settings">
      <summary>Ajustes de la conversación</summary>
      <div className="grid">
        <label>
          Nivel
          <select value={settings.level} onChange={(e) => change({ level: e.target.value as Level })}>
            {['A2', 'B1', 'B2', 'C1'].map((l) => <option key={l}>{l}</option>)}
          </select>
        </label>
        <label>
          Tema
          <select value={settings.topic} onChange={(e) => change({ topic: e.target.value as Topic })}>
            {TOPICS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>
          Correcciones
          <select value={settings.intensity} onChange={(e) => change({ intensity: e.target.value as Intensity })}>
            {INTENSITIES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>
          Voz
          <select value={settings.voice} onChange={(e) => change({ voice: Number(e.target.value) })}>
            {(tutor?.voices.length ? tutor.voices : ['Sin voz instalada']).map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select>
        </label>
        <label>
          Velocidad de la voz: {settings.speed.toFixed(1)}×
          <input type="range" min={0.6} max={1.4} step={0.1} value={settings.speed} onChange={(e) => change({ speed: Number(e.target.value) })} />
        </label>
        <label>
          Silencio para dar por terminado: {(settings.silenceMs / 1000).toFixed(1)} s
          <input type="range" min={400} max={2000} step={100} value={settings.silenceMs} onChange={(e) => change({ silenceMs: Number(e.target.value) })} />
        </label>
        <label>
          Ejecutar el modelo en
          <select value={settings.compute} onChange={(e) => change({ compute: e.target.value as 'cpu' | 'gpu' })}>
            <option value="cpu">Procesador (CPU)</option>
            <option value="gpu">Tarjeta gráfica (Vulkan)</option>
          </select>
        </label>
      </div>
      {error && <p className="banner error" role="alert">{error}</p>}
    </details>
  );
}
