import { useEffect, useState } from 'react';
import type { TutorStatus } from '../../shared/tutor';
import { getTutor } from './api';
import { Conversation } from './Conversation';
import { Listening } from './Listening';
import { Models } from './Models';
import { Practice } from './PracticeView';
import type { PracticeItem } from './practice';

type View = 'talk' | 'practise' | 'listen' | 'models';

const VIEWS: [View, string][] = [
  ['talk', 'Conversar'],
  ['practise', 'Practicar'],
  ['listen', 'Escucha'],
  ['models', 'Modelos'],
];

export function App() {
  const [view, setView] = useState<View>('talk');
  const [tutor, setTutor] = useState<TutorStatus | null>(null);
  const [error, setError] = useState('');
  const [practice, setPractice] = useState<{ item: PracticeItem | null; id: number }>({ item: null, id: 0 });

  const refresh = () =>
    getTutor().then(setTutor, (e: Error) => setError(`No puedo conectar con el servidor: ${e.message}`));
  useEffect(() => void refresh(), [view]);

  return (
    <main>
      {tutor?.simulated && (
        <div className="banner simulated" role="alert">
          ⚠ RESULTADOS SIMULADOS ⚠ No se usan los modelos reales: ni la voz, ni las respuestas, ni las correcciones
          dicen nada de tu pronunciación.
        </div>
      )}
      <header>
        <h1>Tutor de inglés</h1>
        <nav aria-label="Secciones">
          {VIEWS.map(([id, label]) => (
            <button key={id} type="button" aria-current={view === id ? 'page' : undefined} className="tab" onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </nav>
      </header>
      {error && <p className="banner error" role="alert">{error}</p>}
      {/* Hidden rather than unmounted, so a conversation survives a look at another section. */}
      <div hidden={view !== 'talk'}>
        <Conversation
          tutor={tutor}
          visible={view === 'talk'}
          onModels={() => setView('models')}
          onPractise={(item) => {
            setPractice((p) => ({ item, id: p.id + 1 }));
            setView('practise');
          }}
        />
      </div>
      <div hidden={view !== 'practise'}>
        <Practice key={practice.id} start={practice.item} />
      </div>
      <div hidden={view !== 'listen'}>
        <Listening tutor={tutor} visible={view === 'listen'} onModels={() => setView('models')} />
      </div>
      {view === 'models' && <Models onChange={refresh} />}
    </main>
  );
}
