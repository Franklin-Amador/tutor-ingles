/**
 * Typical confusions of Spanish speakers, as data. `impact` (1-10) ranks how much each one hurts
 * intelligibility and decides which correction is shown first.
 */
export type Position = 'any' | 'final' | 'initial-cluster';

export interface Rule {
  id: string;
  kind: 'substitution' | 'deletion' | 'insertion';
  /** ARPAbet bases this rule applies to (`*R`, `*L` = merged units). */
  phones: string[];
  position: Position;
  /** Only when the phone carries (true) or lacks (false) stress. */
  stressed?: boolean;
  /** Only for words whose spelling ends like this. */
  spelling?: RegExp;
  /** Model token sequences the learner may produce instead (substitution), or insert before (insertion). */
  alternatives: string[][];
  /** ARPAbet of those alternatives, for matching human annotations during evaluation. */
  annotated: string[];
  impact: number;
  title: string;
  tip: string;
  examples: string[];
}

const alt = (...items: string[]) => items.map((s) => s.split(' '));
const CONSONANT_LIST = ['B', 'CH', 'D', 'DH', 'F', 'G', 'JH', 'K', 'L', 'M', 'N', 'NG', 'P', 'R', 'S', 'SH', 'T', 'TH', 'V', 'Z', 'ZH'];
const STOPS = ['P', 'B', 'T', 'D', 'K', 'G'];

const sub = (rule: Omit<Rule, 'kind' | 'position'> & { position?: Position }): Rule => ({
  kind: 'substitution',
  position: 'any',
  ...rule,
});

export const RULES: Rule[] = [
  sub({
    id: 'ih-iy', phones: ['IH'], stressed: true, alternatives: alt('iː', 'i'), annotated: ['IY'], impact: 9,
    title: 'Vocal corta /ɪ/ (no es la «i» española)', examples: ['ship / sheep', 'live / leave'],
    tip: 'La /ɪ/ es corta y relajada: baja un poco la mandíbula y la lengua, sin estirar los labios. Suena entre una «i» y una «e».',
  }),
  sub({
    id: 'iy-ih', phones: ['IY'], stressed: true, alternatives: alt('ɪ'), annotated: ['IH'], impact: 8,
    title: 'Vocal larga /iː/', examples: ['sheep / ship', 'seat / sit'],
    tip: 'La /iː/ es larga y tensa: estira los labios como en una sonrisa, sube la lengua hacia el paladar y alarga el sonido.',
  }),
  sub({
    id: 'ae', phones: ['AE'], alternatives: alt('ʌ', 'ɑː', 'a', 'ɛ'), annotated: ['AH', 'AA', 'EH'], impact: 7,
    title: 'Vocal /æ/', examples: ['cat / cut', 'bad / bed'],
    tip: 'Abre mucho la boca y coloca la lengua baja y adelantada, con los labios algo estirados: una «a» dicha con posición de «e».',
  }),
  sub({
    id: 'ah', phones: ['AH'], stressed: true, alternatives: alt('æ', 'ɑː', 'a', 'oʊ'), annotated: ['AE', 'AA', 'OW'], impact: 6,
    title: 'Vocal /ʌ/', examples: ['cup / cap', 'luck / lock'],
    tip: 'La /ʌ/ es corta y central: boca poco abierta, lengua en reposo en el centro y labios sin redondear.',
  }),
  sub({
    id: 'aa', phones: ['AA'], alternatives: alt('æ', 'ʌ', 'oʊ', 'a'), annotated: ['AE', 'AH', 'OW'], impact: 6,
    title: 'Vocal /ɑː/', examples: ['hot / hat', 'cop / cup'],
    tip: 'Abre bien la boca, con la lengua baja y atrás y los labios sin redondear. Es larga, como cuando el médico te pide decir «aaa».',
  }),
  sub({
    id: 'uh-uw', phones: ['UH'], stressed: true, alternatives: alt('uː', 'u'), annotated: ['UW'], impact: 6,
    title: 'Vocal corta /ʊ/', examples: ['full / fool', 'look / Luke'],
    tip: 'La /ʊ/ es corta y relajada: labios apenas redondeados y lengua menos alta que en la «u» española.',
  }),
  sub({
    id: 'uw-uh', phones: ['UW'], stressed: true, alternatives: alt('ʊ'), annotated: ['UH'], impact: 5,
    title: 'Vocal larga /uː/', examples: ['fool / full', 'pool / pull'],
    tip: 'La /uː/ es larga y tensa: redondea y adelanta bien los labios, y sube la parte de atrás de la lengua.',
  }),
  sub({
    id: 'schwa', phones: ['AH'], stressed: false, alternatives: alt('a', 'ɑː', 'ɛ', 'e', 'oʊ', 'o', 'uː', 'u'),
    annotated: ['AA', 'AE', 'EH', 'OW', 'UW'], impact: 1,
    title: 'Vocal neutra /ə/ (schwa)', examples: ['about', 'problem'],
    tip: 'Esta sílaba no lleva acento: relaja boca y lengua y pronuncia una vocal muy corta y neutra, sin convertirla en una «a», «e» u «o» clara.',
  }),
  sub({
    id: 'v-b', phones: ['V'], alternatives: alt('b', 'β'), annotated: ['B'], impact: 7,
    title: '/v/ no es /b/', examples: ['very / berry', 'vest / best'],
    tip: 'Apoya los dientes de arriba sobre el labio de abajo y deja salir el aire haciendo vibrar la voz. Los labios no se juntan.',
  }),
  sub({
    id: 'b-v', phones: ['B'], alternatives: alt('β', 'v'), annotated: ['V'], impact: 5,
    title: '/b/ con los labios cerrados', examples: ['berry / very', 'cab'],
    tip: 'Junta los dos labios por completo y suéltalos de golpe, también entre vocales (en español suele quedar suave y entreabierta).',
  }),
  sub({
    id: 'th', phones: ['TH'], alternatives: alt('t', 's', 'f'), annotated: ['T', 'S', 'F'], impact: 8,
    title: 'Sonido /θ/ (th sorda)', examples: ['think / sink', 'three / tree'],
    tip: 'Saca apenas la punta de la lengua entre los dientes (o tócalos por detrás) y sopla suave, sin voz y sin cortar el aire.',
  }),
  sub({
    id: 'dh', phones: ['DH'], alternatives: alt('d', 'z'), annotated: ['D', 'Z'], impact: 5,
    title: 'Sonido /ð/ (th sonora)', examples: ['then / den', 'they / day'],
    tip: 'Punta de la lengua entre los dientes, con voz y dejando pasar el aire de forma continua. No golpees como en una «d» inicial.',
  }),
  sub({
    id: 'z-s', phones: ['Z'], alternatives: alt('s'), annotated: ['S'], impact: 5,
    title: '/z/ sonora', examples: ['zoo / Sue', 'eyes / ice'],
    tip: 'Coloca la lengua como para la «s» pero haz vibrar las cuerdas vocales, como el zumbido de una abeja. Tócate la garganta para notarlo.',
  }),
  sub({
    id: 's-z', phones: ['S'], alternatives: alt('z'), annotated: ['Z'], impact: 4,
    title: '/s/ sorda', examples: ['Sue / zoo', 'ice / eyes'],
    tip: 'Es la «s» sin voz: solo sale aire. Si al tocarte la garganta notas vibración, estás diciendo /z/.',
  }),
  sub({
    id: 's-th', phones: ['S'], alternatives: alt('θ'), annotated: ['TH'], impact: 6,
    title: '/s/ no es «th»', examples: ['sink / think', 'sick / thick'],
    tip: 'Deja la punta de la lengua detrás de los dientes, cerca de las encías, sin asomarla entre ellos.',
  }),
  sub({
    id: 'd-dh', phones: ['D'], alternatives: alt('ð'), annotated: ['DH'], impact: 5,
    title: '/d/ con cierre', examples: ['den / then', 'ladder'],
    tip: 'La punta de la lengua toca las encías y corta el aire del todo, también entre vocales (en español suele quedar suave).',
  }),
  sub({
    id: 'n-ng', phones: ['N'], position: 'final', alternatives: alt('ŋ'), annotated: ['NG'], impact: 3,
    title: '/n/ final', examples: ['sin / sing', 'ran / rang'],
    tip: 'Termina con la punta de la lengua apoyada en las encías, no con la parte de atrás contra el paladar.',
  }),
  sub({
    id: 'sh-ch', phones: ['SH'], alternatives: alt('tʃ', 's'), annotated: ['CH', 'S'], impact: 7,
    title: '/ʃ/ continua', examples: ['shoes / choose', 'wash / watch'],
    tip: 'Redondea un poco los labios y deja salir el aire sin interrupción, como al pedir silencio: «shhh». La lengua no toca el paladar.',
  }),
  sub({
    id: 'ch-sh', phones: ['CH'], alternatives: alt('ʃ'), annotated: ['SH'], impact: 6,
    title: '/tʃ/ con cierre', examples: ['chair / share', 'watch / wash'],
    tip: 'Empieza cortando el aire con la lengua contra el paladar (como una «t») y suéltalo en «sh».',
  }),
  sub({
    id: 'jh', phones: ['JH'], alternatives: alt('j', 'ʒ', 'tʃ'), annotated: ['Y', 'ZH', 'CH'], impact: 6,
    title: 'Sonido /dʒ/', examples: ['jet / yet', 'joke / yolk'],
    tip: 'Apoya la lengua contra el paladar como en una «d», y suéltala con voz hacia «zh». Debe haber un cierre completo al empezar.',
  }),
  sub({
    id: 'y-jh', phones: ['Y'], alternatives: alt('dʒ', 'ʒ'), annotated: ['JH', 'ZH'], impact: 6,
    title: 'Sonido /j/ (y suave)', examples: ['yet / jet', 'year / jeer'],
    tip: 'Es como una «i» rápida: la lengua se acerca al paladar sin tocarlo y enseguida pasa a la vocal.',
  }),
  sub({
    id: 'w', phones: ['W'], alternatives: alt('ɡ w', 'ɡ', 'b'), annotated: ['G', 'B'], impact: 5,
    title: 'Sonido /w/ sin «g»', examples: ['wood', 'would'],
    tip: 'Redondea mucho los labios como para una «u» y ábrelos hacia la vocal, sin cerrar la garganta: no empieces con «g».',
  }),
  sub({
    id: 'h-x', phones: ['HH'], alternatives: alt('x'), annotated: [], impact: 4,
    title: '/h/ suave', examples: ['hat', 'house'],
    tip: 'Es solo un soplo de aire desde la garganta, sin roce. No uses la «j» española fuerte.',
  }),
  sub({
    id: 'r', phones: ['R'], alternatives: alt('r', 'ɾ'), annotated: [], impact: 4,
    title: '/ɹ/ inglesa', examples: ['red', 'very'],
    tip: 'Lleva la lengua hacia atrás sin tocar el paladar y redondea un poco los labios. No hagas vibrar ni golpees con la punta.',
  }),
  sub({
    id: 'ng-n', phones: ['NG'], alternatives: alt('n', 'n ɡ'), annotated: ['N'], impact: 4,
    title: 'Sonido /ŋ/', examples: ['sing / sin', 'thing / thin'],
    tip: 'Toca el velo del paladar con la parte de atrás de la lengua y deja salir el sonido por la nariz. La punta queda abajo y no añadas «g» al final.',
  }),
  {
    id: 'h-drop', kind: 'deletion', phones: ['HH'], position: 'any', alternatives: [], annotated: [], impact: 5,
    title: 'No omitas la /h/', examples: ['hair / air', 'heat / eat'],
    tip: 'Antes de la vocal suelta un soplo de aire claro, como al empañar un cristal.',
  },
  {
    id: 'ed-deletion', kind: 'deletion', phones: ['T', 'D'], position: 'final', spelling: /ed$/, alternatives: [],
    annotated: [], impact: 7, title: 'Terminación -ed', examples: ['walked', 'played'],
    tip: 'Marca el final: una /t/ o /d/ breve pegada a la consonante anterior (walked = «wɔːkt»), sin añadir otra sílaba.',
  },
  {
    id: 's-ending-deletion', kind: 'deletion', phones: ['S', 'Z'], position: 'final', spelling: /s'?$/, alternatives: [],
    annotated: [], impact: 7, title: 'Terminación -s', examples: ['works', 'dogs'],
    tip: 'No te comas la «s» final: alárgala un poco. Lleva voz /z/ tras sonidos sonoros (dogs) y es sorda /s/ tras sordos (cats).',
  },
  {
    id: 'final-stop-deletion', kind: 'deletion', phones: STOPS, position: 'final', alternatives: [], annotated: [],
    impact: 5, title: 'Consonante final', examples: ['cap', 'bed'],
    tip: 'Completa el cierre final (labios, punta o fondo de la lengua) aunque casi no lo sueltes con aire.',
  },
  {
    id: 'final-deletion', kind: 'deletion', phones: CONSONANT_LIST.filter((p) => !STOPS.includes(p)),
    position: 'final', alternatives: [], annotated: [], impact: 6,
    title: 'Consonante final omitida', examples: ['five', 'call'],
    tip: 'Pronuncia la consonante final completa; en inglés cambia el significado de la palabra.',
  },
  {
    id: 'ed-syllable', kind: 'insertion', phones: ['T', 'D'], position: 'final', spelling: /ed$/,
    alternatives: alt('ɛ', 'e'), annotated: ['EH'], impact: 6,
    title: '-ed sin sílaba extra', examples: ['walked', 'called'],
    tip: 'La «e» de -ed es muda salvo tras /t/ o /d/: une directamente la consonante final con /t/ o /d/.',
  },
  {
    id: 'prothetic-e', kind: 'insertion', phones: ['S'], position: 'initial-cluster',
    alternatives: alt('ɛ', 'e', 'ə'), annotated: ['EH', 'AH'], impact: 7,
    title: '«s» inicial sin «e» delante', examples: ['school', 'Spain'],
    tip: 'Empieza directamente con un «sss» largo y luego añade la consonante: «sss-kuːl», sin ninguna vocal antes.',
  },
];

export const RULES_BY_ID = new Map(RULES.map((r) => [r.id, r]));
