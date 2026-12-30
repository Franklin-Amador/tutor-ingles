import { useEffect, useRef, useState } from 'react';
import { LIMITS, type AssessmentResult, type StatusResponse } from '../../shared/types';
import { assessAudio, getStatus } from './api';
import { loadWavFile, play, startRecording, type Recording } from './audio';
import { PRACTICE, PRACTICE_ITEMS, phraseFor, type PracticeItem } from './practice';
import { Results, type Scored } from './Results';
import { Target } from './Target';

function micMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'No tengo permiso para usar el micrófono. Permítelo desde el icono junto a la barra de direcciones y vuelve a intentarlo. También puedes cargar un archivo WAV.';
  }
  if (name === 'NotFoundError') return 'No encuentro ningún micrófono. Conecta uno o carga un archivo WAV.';
  return `No se pudo usar el micrófono: ${(error as Error).message}`;
}

export function App() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [text, setText] = useState(PRACTICE_ITEMS[0]!.text);
  const [focus, setFocus] = useState<string | undefined>(PRACTICE_ITEMS[0]!.focus);
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'sending'>('idle');
  const [level, setLevel] = useState(0);
  const [audio, setAudio] = useState<Float32Array | null>(null);
  const [result, setResult] = useState<{ value: AssessmentResult; audio: Float32Array; previous: Scored | null; id: number } | null>(null);
  const [message, setMessage] = useState('');
  const recording = useRef<Recording | null>(null);
  const history = useRef(new Map<string, Scored>());
  const timer = useRef<number | undefined>(undefined);
  const attempts = useRef(0);

  useEffect(() => {
    getStatus().then(setStatus, (e: Error) => setMessage(`No puedo conectar con el servidor: ${e.message}`));
    return () => {
      window.clearTimeout(timer.current);
      recording.current?.cancel();
    };
  }, []);

  function changeText(value: string, focusWord?: string) {
    setText(value);
    setFocus(focusWord);
    setResult(null);
    setAudio(null);
    setMessage('');
  }

  async function record() {
    setMessage('');
    setResult(null);
    setPhase('starting');
    try {
      recording.current = await startRecording(setLevel);
      setPhase('recording');
      timer.current = window.setTimeout(() => void stop(), LIMITS.maxSeconds * 1000);
    } catch (error) {
      setMessage(micMessage(error));
      setPhase('idle');
    }
  }

  async function stop() {
    window.clearTimeout(timer.current);
    const active = recording.current;
    recording.current = null;
    if (!active) return;
    setAudio(await active.stop());
    setLevel(0);
    setPhase('idle');
  }

  async function loadFile(file: File | undefined) {
    if (!file) return;
    setMessage('');
    setResult(null);
    try {
      setAudio(await loadWavFile(file));
    } catch (error) {
      setAudio(null);
      setMessage((error as Error).message);
    }
  }

  async function send() {
    if (!audio) return;
    setPhase('sending');
    setMessage('');
    const key = text.trim().toLowerCase();
    try {
      const value = await assessAudio(audio, text, focus);
      setResult({ value, audio, previous: history.current.get(key) ?? null, id: ++attempts.current });
      if (value.kind === 'scored') history.current.set(key, value);
    } catch (error) {
      setMessage((error as Error).message);
    }
    setPhase('idle');
  }

  function choose(item: PracticeItem) {
    changeText(item.text, item.focus);
  }

  const simulated = status?.model.simulated || result?.value.simulated;
  const busy = phase !== 'idle';

  return (
    <main>
      {simulated && (
        <div className="banner simulated" role="alert">
          ⚠ RESULTADOS SIMULADOS ⚠ El modelo real no se está usando: las correcciones no dicen nada de tu pronunciación.
        </div>
      )}
      <h1>Tutor de pronunciación</h1>
      {status && !status.ready && (
        <div className="banner missing" role="alert">
          {status.model.error ?? (
            <>
              El modelo de pronunciación no está instalado, así que todavía no puedo evaluar. Ejecuta{' '}
              <code>npm run models:download</code> y revisa el README. Carpeta esperada: <code>{status.model.directory}</code>
            </>
          )}
        </div>
      )}

      <section aria-labelledby="choose-title">
        <h2 id="choose-title">1. Elige qué decir</h2>
        <label htmlFor="practice">Práctica por sonido</label>
        <select id="practice" value="" disabled={busy} onChange={(e) => { const item = PRACTICE_ITEMS[Number(e.target.value)]; if (e.target.value && item) choose(item); }}>
          <option value="">Elige una frase…</option>
          {PRACTICE.map((group) => (
            <optgroup key={group.sound} label={group.sound}>
              {group.items.map((item) => (
                <option key={item.text} value={PRACTICE_ITEMS.indexOf(item)}>
                  {item.focus}: {item.text}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <label htmlFor="text">…o escribe tu propio texto en inglés</label>
        <textarea id="text" lang="en" rows={2} maxLength={LIMITS.maxTextLength} value={text} disabled={busy} onChange={(e) => changeText(e.target.value)} />
        <Target text={text} focus={focus} />
      </section>

      <section aria-labelledby="record-title">
        <h2 id="record-title">2. Grábate</h2>
        <div className="row">
          {phase === 'recording' ? (
            <button type="button" className="primary" onClick={() => void stop()}>■ Parar</button>
          ) : (
            <button type="button" className="primary" disabled={busy} onClick={() => void record()}>
              ● {result ? 'Repetir' : 'Grabar'}
            </button>
          )}
          <label htmlFor="level">Nivel</label>
          <meter id="level" min={0} max={1} low={0.05} high={0.9} optimum={0.4} value={level} />
        </div>
        <label htmlFor="file">O carga un WAV (mono, 16 bits)</label>
        <input id="file" type="file" accept=".wav,audio/wav" disabled={busy} onChange={(e) => { void loadFile(e.target.files?.[0]); e.target.value = ''; }} />
        <div className="row">
          <button type="button" disabled={!audio || busy} onClick={() => audio && play(audio)}>▶ Escuchar mi audio</button>
          <button type="button" className="primary" disabled={!audio || busy || !text.trim() || !status?.ready} onClick={() => void send()}>
            Evaluar
          </button>
        </div>
        <p role="status">
          {phase === 'starting' && 'Abriendo el micrófono…'}
          {phase === 'recording' && 'Grabando… pulsa Parar al terminar.'}
          {phase === 'sending' && 'Analizando…'}
          {phase === 'idle' && audio && `Audio listo (${(audio.length / LIMITS.sampleRate).toFixed(1)} s).`}
        </p>
        {message && <p className="banner missing" role="alert">{message}</p>}
      </section>

      <div aria-live="polite">
        {result?.value.kind === 'rejected' && <p className="banner missing">{result.value.message}</p>}
        {result?.value.kind === 'scored' && (
          <Results
            key={result.id}
            scored={result.value}
            previous={result.previous}
            audio={result.audio}
            focus={focus}
            phrase={result.value.shortContext ? phraseFor(text) : null}
            onPractise={choose}
          />
        )}
      </div>
      <p className="muted">Todo se procesa en tu ordenador. El audio no se guarda.</p>
    </main>
  );
}
