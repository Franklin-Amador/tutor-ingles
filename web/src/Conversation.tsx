import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CONVERSATION, type PracticeState, type Settings, type TutorStatus } from '../../shared/tutor';
import { getStatus, getTutor } from './api';
import { play } from './audio';
import { Icon, type IconName } from './Icon';
import { ModelAudio } from './ModelAudio';
import { Reliability } from './Reliability';
import type { PracticeItem } from './practice';
import { SettingsPanel } from './SettingsPanel';
import { useConversation, type Bubble, type Phase } from './useConversation';
import { STATUS, WordDetails } from './Words';

const PHASES: Record<Phase, string> = {
  off: 'Sin conversación',
  connecting: 'Cargando los modelos…',
  listening: 'Escuchando: habla cuando quieras',
  thinking: 'Pensando…',
  speaking: 'Hablando (Espacio para interrumpir)',
  repeat: 'Repite la frase',
};
const PHASE_ICONS: Partial<Record<Phase, IconName>> = { listening: 'mic', thinking: 'dots', speaking: 'speaker', repeat: 'repeat' };

const RESULTS: Record<PracticeState, string> = {
  conseguido: '✓ Esta vez no detecté el error',
  'sin-confirmar': '? Sin confirmar',
  'por-practicar': '✗ Por practicar',
};

function playClips(clips: NonNullable<Bubble['audio']>) {
  if (!clips.length) return;
  const total = new Float32Array(clips.reduce((n, c) => n + c.samples.length, 0));
  clips.reduce((offset, c) => (total.set(c.samples, offset), offset + c.samples.length), 0);
  // play() expects 16 kHz; other rates go through an AudioBuffer.
  const context = new AudioContext();
  const buffer = context.createBuffer(1, total.length, clips[0]!.sampleRate);
  buffer.copyToChannel(total, 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.onended = () => void context.close();
  source.start();
}

function Turn({ bubble, showColours, name }: { bubble: Bubble; showColours: boolean; name: string }) {
  const [selected, setSelected] = useState<number | null>(null);
  const user = bubble.who === 'user';
  const audio = bubble.audio?.[0]?.samples ?? null;
  const word = selected === null ? null : bubble.words?.[selected];
  return (
    <li className={`bubble ${bubble.who}`}>
      <strong>{user ? 'Tú' : name}</strong>
      {user && bubble.words && showColours ? (
        <span className="words" lang="en">
          {bubble.words.map((w, i) => (
            <button
              key={i}
              type="button"
              className={`word inline ${w.status}`}
              aria-expanded={selected === i}
              aria-label={`${w.text}: ${STATUS[w.status].label}`}
              onClick={() => setSelected(selected === i ? null : i)}
            >
              {w.text} <span aria-hidden="true">{STATUS[w.status].symbol}</span>
            </button>
          ))}
        </span>
      ) : (
        <p lang="en">{bubble.text}</p>
      )}
      <div className="row">
        {user && audio && (
          <button type="button" onClick={() => play(audio)}>
            <Icon name="play" /> Mi audio
          </button>
        )}
        {!user && !!bubble.audio?.length && (
          <button type="button" onClick={() => playClips(bubble.audio!)}>
            <Icon name="play" /> Repetir
          </button>
        )}
        {user && bubble.main && showColours && <ModelAudio text={bubble.text} />}
      </div>
      {word && <WordDetails word={word} audio={audio} />}
    </li>
  );
}

interface Props {
  tutor: TutorStatus | null;
  visible: boolean;
  onModels: () => void;
  onPractise: (item: PracticeItem) => void;
}

export function Conversation({ tutor, visible, onModels, onPractise }: Props) {
  const talk = useConversation(visible);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [typed, setTyped] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const { phase, interrupt } = talk;
  const active = phase !== 'off' && phase !== 'connecting';
  const myTurn = phase === 'listening' || phase === 'repeat';
  const name = tutor?.tutorName ?? 'Tutor';
  const missing = tutor?.missing ?? [];
  const [lowMemory, setLowMemory] = useState<string | null>(null);
  const [reliable, setReliable] = useState<string[]>();

  useEffect(() => {
    void getStatus().then((s) => setReliable(s.thresholds.reliableInConversation), () => {});
  }, []);

  // Free memory changes all the time: look again whenever a conversation could be started.
  useEffect(() => {
    if (!visible || phase !== 'off') return;
    const check = () => void getTutor().then((t) => setLowMemory(t.memoryWarning), () => {});
    check();
    const timer = setInterval(check, 15_000);
    return () => clearInterval(timer);
  }, [visible, phase]);
  // Colours appear while talking only if corrections are immediate; otherwise once the summary is shown.
  const showColours = settings?.intensity === 'al-momento' || talk.summary !== null;

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [talk.bubbles.length]);

  useEffect(() => {
    if (!visible || phase !== 'speaking') return;
    const onKey = (e: KeyboardEvent) => {
      // Space keeps its normal meaning on controls.
      if (e.code !== 'Space' || (e.target as HTMLElement).closest('button, input, textarea, select, summary')) return;
      e.preventDefault();
      interrupt();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, phase, interrupt]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = typed.trim();
    if (!text || !myTurn) return;
    talk.send({ type: 'typed', text });
    setTyped('');
  }

  return (
    <>
      {missing.length > 0 && (
        <div className="banner missing">
          <p>Para conversar todavía falta: {missing.join(', ')}.</p>
          <button type="button" className="primary" onClick={onModels}>Preparar los modelos</button>
        </div>
      )}
      <SettingsPanel tutor={tutor} onSaved={setSettings} />

      <section aria-labelledby="talk-title">
        <h2 id="talk-title">Conversar con {name}</h2>
        <p className="muted">Usa auriculares si puedes. El micrófono se ignora mientras {name} habla.</p>
        {phase === 'off' && <Reliability reliable={reliable} conversation />}
        <ol className="transcript" role="log" aria-label="Conversación">
          {talk.bubbles.map((b) => (
            <Turn key={b.key} bubble={b} showColours={showColours} name={name} />
          ))}
        </ol>
        {talk.bubbles.length === 0 && <p className="empty">Aquí aparecerá la conversación.</p>}
        <div ref={end} />
        {talk.notices.map((n) => <p key={n} className="notice">{n}</p>)}
        {talk.error && <p className="banner error" role="alert">{talk.error}</p>}
        {talk.micError && <p className="banner error" role="alert">{talk.micError}</p>}

        <p className={`state ${phase}${phase === 'connecting' ? ' loading' : ''}`} role="status">
          {PHASE_ICONS[phase] && <Icon name={PHASE_ICONS[phase]} />}
          {PHASES[phase]}
        </p>
        {phase === 'repeat' && talk.repeat && (
          <div className="correction main">
            <p>Repite en voz alta:</p>
            <p className="target" lang="en">{talk.repeat.chunk}</p>
            <div className="row">
              <ModelAudio text={talk.repeat.chunk} />
              <button type="button" onClick={() => talk.send({ type: 'skip_repeat' })}>Saltar</button>
            </div>
          </div>
        )}

        {phase === 'off' && lowMemory && <p className="banner missing" role="alert">{lowMemory}</p>}
        <div className="row">
          {phase === 'off' ? (
            <button type="button" className="primary" disabled={!tutor || missing.length > 0} onClick={() => void talk.start()}>
              <Icon name="mic" /> Empezar conversación
            </button>
          ) : (
            <>
              <button type="button" className="primary" disabled={!myTurn} onClick={() => talk.send({ type: 'end_turn' })}>
                He terminado
              </button>
              <button type="button" disabled={phase !== 'speaking' && phase !== 'thinking'} onClick={interrupt}>
                <Icon name="hand" /> Interrumpir
              </button>
              <button type="button" disabled={!active} onClick={() => talk.send({ type: 'finish' })}>
                Terminar y ver resumen
              </button>
              <button type="button" onClick={talk.stop}>Cerrar</button>
              <label htmlFor="mic-level">Nivel</label>
              <meter id="mic-level" min={0} max={1} low={0.05} high={0.9} optimum={0.4} value={myTurn ? talk.level : 0} />
            </>
          )}
        </div>
        {active && (
          <form className="row" onSubmit={submit}>
            <label htmlFor="typed">O escribe en inglés</label>
            <input id="typed" type="text" lang="en" maxLength={CONVERSATION.maxTypedLength} value={typed} onChange={(e) => setTyped(e.target.value)} />
            <button type="submit" disabled={!myTurn || !typed.trim()}>Enviar</button>
          </form>
        )}
      </section>

      {talk.summary && (
        <section aria-labelledby="summary-title">
          <h2 id="summary-title">Resumen de pronunciación</h2>
          <Reliability reliable={reliable} conversation />
          {talk.summary.length === 0 ? (
            <p>No he anotado errores en esta conversación. Eso no significa que la pronunciación fuera correcta.</p>
          ) : (
            <ul>
              {talk.summary.map((item, i) => (
                <li key={i}>
                  <p>
                    <strong lang="en">{item.word}</strong> <span className={`result ${item.result}`}>{RESULTS[item.result]}</span>: {item.title}. Esperado /{item.expected}/, oído{' '}
                    {item.heard ? `/${item.heard}/` : '(nada)'}. {item.tip}
                  </p>
                  <div className="row">
                    <ModelAudio text={item.chunk} />
                    <button type="button" onClick={() => onPractise({ text: item.chunk, focus: item.word })}>
                      <Icon name="repeat" /> <span>Repetir «<span lang="en">{item.chunk}</span>»</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p className="muted">Todo se procesa en tu ordenador. El audio no se guarda.</p>
    </>
  );
}
