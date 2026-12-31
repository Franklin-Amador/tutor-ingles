import type { PhoneResult, WordResult, WordStatus } from '../../shared/types';
import { play } from './audio';
import { Icon } from './Icon';
import { ModelAudio } from './ModelAudio';

/** Symbol and text always accompany the colour. */
export const STATUS: Record<WordStatus, { symbol: string; label: string }> = {
  ok: { symbol: '·', label: 'sin error detectado' },
  dudoso: { symbol: '?', label: 'posible, sin confirmar' },
  error: { symbol: '✗', label: 'para corregir' },
  no_evaluada: { symbol: '–', label: 'no evaluada' },
};

export function Badge({ status }: { status: WordStatus }) {
  return (
    <span className={`badge ${status}`}>
      <span aria-hidden="true">{STATUS[status].symbol}</span> {STATUS[status].label}
    </span>
  );
}

export const ipa = (text: string) => <span className="ipa">/{text}/</span>;

export function heardText(phone: PhoneResult) {
  if (phone.heard === null) return '—';
  return phone.heard === '' ? '(nada)' : ipa(phone.heard);
}

export function WordDetails({ word, audio }: { word: WordResult; audio: Float32Array | null }) {
  return (
    <>
      <h3>Sonidos de «<span lang="en">{word.text}</span>»</h3>
      {word.phones.length === 0 ? (
        <p>Esta palabra no está en el diccionario de pronunciación y no se evalúa.</p>
      ) : (
        <>
          {audio && word.startMs !== null && (
            <button type="button" onClick={() => play(audio, word.startMs!, word.endMs!)}>
              <Icon name="play" /> Escuchar la palabra
            </button>
          )}{' '}
          <ModelAudio text={word.text} label="Modelo de la palabra" />
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Esperado</th>
                  <th scope="col">Oído</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Tu audio</th>
                </tr>
              </thead>
              <tbody>
                {word.phones.map((p, i) => (
                  <tr key={i}>
                    <td>{ipa(p.expected)}</td>
                    <td>{heardText(p)}</td>
                    <td>
                      <Badge status={p.status} />
                    </td>
                    <td>
                      <button type="button" disabled={!audio} aria-label={`Escuchar el sonido ${p.expected}`} onClick={() => audio && play(audio, p.startMs, p.endMs)}>
                        <Icon name="play" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
