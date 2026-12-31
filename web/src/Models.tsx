import { useCallback, useEffect, useState } from 'react';
import type { DownloadJob, ModelInfo, ModelsResponse, Settings, Verdict } from '../../shared/tutor';
import { cancelDownload, downloadModel, getJob, getModels, getSettings, measureModel, saveSettings } from './api';
import { Icon } from './Icon';

const ROLES: [ModelInfo['role'], string, string][] = [
  ['pronunciation', 'Evaluación de pronunciación', 'Necesario.'],
  ['llm', 'Modelo de conversación', 'Necesitas uno.'],
  ['runtime', 'Programa que ejecuta el modelo', 'Necesitas uno (mejor la versión Vulkan).'],
  ['stt', 'Voz a texto', 'Necesitas uno.'],
  ['tts', 'Voz del tutor', 'Necesitas una.'],
  ['vad', 'Detector de voz', 'Necesario.'],
];
const VERDICTS: Record<Verdict, string> = {
  recomendado: '✓ Recomendado',
  posible: '? Posible',
  no_recomendado: '✗ No recomendado',
};
const CHOICE: Partial<Record<ModelInfo['role'], 'llmId' | 'sttId' | 'ttsId'>> = { llm: 'llmId', stt: 'sttId', tts: 'ttsId' };

const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const running = (job: DownloadJob | null) => job?.state === 'descargando' || job?.state === 'extrayendo';

export function Models({ onChange }: { onChange: () => void }) {
  const [data, setData] = useState<ModelsResponse | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [job, setJob] = useState<DownloadJob | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [models, stored] = await Promise.all([getModels(), getSettings()]);
      setData(models);
      setSettings(stored);
      setJob(models.job);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const busy = running(job);
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => {
      getJob().then(({ job: next }) => {
        setJob(next);
        if (!running(next)) {
          void load();
          onChange();
        }
      }, (e: Error) => setError(e.message));
    }, 700);
    return () => window.clearInterval(timer);
  }, [busy, load, onChange]);

  const attempt = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
    onChange();
  };

  if (!data) return <p className={error ? 'banner error' : 'loading'} role="status">{error || 'Mirando tu equipo…'}</p>;
  const { hardware } = data;

  return (
    <>
      <section aria-labelledby="pc-title">
        <h2 id="pc-title">Tu equipo</h2>
        <ul>
          <li>Procesador: {hardware.cpu} ({hardware.cores} núcleos)</li>
          <li>Memoria: {gb(hardware.totalRam)} (libre ahora: {gb(hardware.freeRam)})</li>
          <li>Gráfica: {hardware.gpus.map((g) => `${g.name} (${gb(g.vram)})`).join(', ') || 'no detectada'}</li>
          <li>Disco libre: {gb(hardware.freeDisk)}</li>
        </ul>
        {data.models.some((m) => m.recommendation.warning && m.role === 'llm' && m.recommendation.verdict !== 'no_recomendado') && (
          <p className="notice">Queda poca memoria libre ahora mismo: cierra programas antes de conversar.</p>
        )}
        <p className="muted">
          Las recomendaciones son estimaciones hasta que pulses «Probar en esta PC». Los modelos se guardan en{' '}
          <code>{data.directory}</code>. Descargar es lo único que usa internet.
        </p>
        {error && <p className="banner error" role="alert">{error}</p>}
      </section>

      {ROLES.map(([role, title, hint]) => (
        <section key={role} aria-labelledby={`role-${role}`}>
          <h2 id={`role-${role}`}>{title}</h2>
          <p className="muted">{hint}</p>
          {data.models.filter((m) => m.role === role).map((m) => {
            const mine = job?.id === m.id ? job : null;
            const choice = CHOICE[m.role];
            return (
              <article key={m.id} className="model">
                <h3>{m.name}</h3>
                <p>{m.notes}</p>
                <p>
                  <span className={`badge ${m.recommendation.verdict}`}>{VERDICTS[m.recommendation.verdict]}</span>{' '}
                  {m.recommendation.reason}
                </p>
                <p className="muted">
                  Descarga {mb(m.downloadBytes)} · Licencia: {m.licence} · {m.installed ? 'Instalado' : 'No instalado'}
                </p>
                {m.measurement && (
                  <p className="muted">
                    Medido: {m.measurement.tokensPerSecond} tokens/s, primer token {m.measurement.firstTokenMs} ms
                    {m.measurement.peakMemoryMb ? `, ${m.measurement.peakMemoryMb} MB` : ''}.
                  </p>
                )}
                {mine && running(mine) ? (
                  <div className="row">
                    <label htmlFor={`progress-${m.id}`}>{mine.state === 'extrayendo' ? 'Extrayendo…' : `Descargando ${mb(mine.bytes)} de ${mb(mine.total)}`}</label>
                    <progress id={`progress-${m.id}`} max={mine.total} value={mine.bytes} />
                    <button type="button" onClick={() => void attempt(() => cancelDownload(m.id))}>Cancelar</button>
                  </div>
                ) : confirming === m.id ? (
                  <div className="notice">
                    <p>
                      Se descargarán {mb(m.downloadBytes)} (ocupará unos {mb(m.diskBytes)}; tienes {gb(hardware.freeDisk)} libres).
                      Licencia: {m.licence}.
                    </p>
                    <div className="row">
                      <button type="button" className="primary" onClick={() => { setConfirming(null); void attempt(() => downloadModel(m.id)); }}>
                        Confirmar descarga
                      </button>
                      <button type="button" onClick={() => setConfirming(null)}>No descargar</button>
                    </div>
                  </div>
                ) : (
                  <div className="row">
                    {!m.installed && (
                      <button type="button" disabled={busy} onClick={() => setConfirming(m.id)}>Descargar…</button>
                    )}
                    {choice && m.installed && settings && (
                      <button type="button" aria-pressed={settings[choice] === m.id} onClick={() => void attempt(() => saveSettings({ ...settings, [choice]: m.id }))}>
                        {settings[choice] === m.id ? <><Icon name="check" /> Elegido</> : 'Usar este'}
                      </button>
                    )}
                    {m.role === 'llm' && m.installed && (
                      <button
                        type="button"
                        disabled={measuring !== null}
                        onClick={() => {
                          setMeasuring(m.id);
                          void attempt(() => measureModel(m.id)).finally(() => setMeasuring(null));
                        }}
                      >
                        {measuring === m.id ? 'Midiendo… (hasta un minuto)' : 'Probar en esta PC'}
                      </button>
                    )}
                  </div>
                )}
                {mine?.state === 'error' && <p className="banner error" role="alert">{mine.error}</p>}
                {mine?.state === 'cancelado' && <p>Descarga cancelada. Si la repites, continúa donde quedó.</p>}
              </article>
            );
          })}
        </section>
      ))}
    </>
  );
}
