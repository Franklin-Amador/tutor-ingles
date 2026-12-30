/** Practice is always a short phrase with one focus word: isolated words are scored unreliably. */
export interface PracticeItem {
  text: string;
  focus: string;
  /** Items sharing an id are a minimal pair: same carrier phrase, different focus word. */
  pair?: string;
}

export interface PracticeGroup {
  sound: string;
  items: PracticeItem[];
}

const pair = (carrier: string, first: string, second: string): PracticeItem[] =>
  [first, second].map((focus) => ({ text: carrier.replace('_', focus), focus, pair: `${first}/${second}` }));

const one = (text: string, focus: string): PracticeItem => ({ text, focus });

export const PRACTICE: PracticeGroup[] = [
  { sound: '/ɪ/ e /iː/', items: [...pair('I saw a _ today.', 'ship', 'sheep'), ...pair('I want to _ here.', 'live', 'leave'), one('Please sit in this seat.', 'seat')] },
  { sound: '/æ/, /ʌ/ y /ɑː/', items: [...pair('He has a small _.', 'cat', 'cut'), ...pair('Can you say _ again?', 'hat', 'hot')] },
  { sound: '/ʊ/ y /uː/', items: [...pair('Can you say _ again?', 'full', 'fool'), one('The pool is full of food.', 'pool')] },
  { sound: '/b/ y /v/', items: [...pair('Can you say _ again?', 'very', 'berry'), ...pair('That is my _.', 'vest', 'best')] },
  { sound: 'th: /θ/ y /ð/', items: [...pair('Can you say _ again?', 'think', 'sink'), ...pair('Can you say _ again?', 'then', 'den')] },
  { sound: '/s/ y /z/', items: [...pair('Look at the _ now.', 'ice', 'eyes'), ...pair('Can you say _ again?', 'Sue', 'zoo')] },
  { sound: '/ʃ/ y /tʃ/', items: [...pair('I need to _ it.', 'wash', 'watch'), ...pair('Can you say _ again?', 'shoes', 'choose')] },
  { sound: '/dʒ/ y /j/', items: [...pair('Can you say _ again?', 'jet', 'yet'), one('Did you enjoy the job yesterday?', 'job')] },
  { sound: '/h/', items: pair('I can feel the _.', 'hair', 'air') },
  { sound: 's inicial + consonante', items: [one('She studies at my school.', 'school'), one('We want to visit Spain.', 'Spain'), one('They live on my street.', 'street')] },
  { sound: 'Finales, -ed y -s', items: [...pair('They _ around town.', 'walked', 'walk'), one('He works very hard.', 'works'), one('I need five more minutes.', 'five')] },
  { sound: '/ŋ/', items: pair('I heard them _ today.', 'sing', 'sin') },
];

export const PRACTICE_ITEMS: PracticeItem[] = PRACTICE.flatMap((g) => g.items);

const bare = (text: string) => text.toLowerCase().replace(/[^a-z' ]/g, ' ').trim();

/** A practice phrase that puts the given short text in context, if there is one. */
export function phraseFor(text: string): PracticeItem | null {
  const wanted = bare(text);
  if (!wanted) return null;
  return (
    PRACTICE_ITEMS.find((i) => bare(i.focus) === wanted) ??
    PRACTICE_ITEMS.find((i) => ` ${bare(i.text)} `.includes(` ${wanted} `)) ??
    null
  );
}
