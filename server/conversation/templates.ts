/**
 * What the tutor says about pronunciation. Deterministic: the language model never judges
 * pronunciation. Sounds are described in plain words because a voice cannot read IPA.
 */
interface SoundText {
  /** What the word needs. */
  want: string;
  /** What was heard instead; absent for omissions and insertions. */
  got?: string;
}

const SOUNDS: Record<string, SoundText> = {
  'ih-iy': { want: 'the short, relaxed i, as in ship', got: 'a long ee, as in sheep' },
  'iy-ih': { want: 'the long ee, as in sheep', got: 'the short i, as in ship' },
  ae: { want: 'the wide open a, as in cat', got: 'a different vowel' },
  ah: { want: 'the short, central u, as in cup', got: 'a different vowel' },
  aa: { want: 'the open ah, as in hot', got: 'a different vowel' },
  'uh-uw': { want: 'the short oo, as in book', got: 'a long oo, as in food' },
  'uw-uh': { want: 'the long oo, as in food', got: 'a short oo, as in book' },
  schwa: { want: 'a very light, relaxed vowel', got: 'a strong, full vowel' },
  'v-b': { want: 'a v, with your top teeth on your lip', got: 'a b' },
  'b-v': { want: 'a b, with both lips closed', got: 'something like a v' },
  th: { want: 'the soft th, with your tongue between your teeth', got: 'a different consonant' },
  dh: { want: 'the voiced th, as in this', got: 'a harder consonant' },
  'z-s': { want: 'a buzzing z', got: 'a hissing s' },
  's-z': { want: 'a clear hissing s', got: 'a buzzing z' },
  's-th': { want: 'an s, with your tongue behind your teeth', got: 'a th' },
  'd-dh': { want: 'a firm d', got: 'a soft th' },
  'n-ng': { want: 'a final n, with the tip of your tongue up', got: 'the ng sound' },
  'sh-ch': { want: 'a smooth sh', got: 'something like ch or s' },
  'ch-sh': { want: 'a ch, which starts with a stop', got: 'a sh' },
  jh: { want: 'the j sound, as in job', got: 'a softer sound' },
  'y-jh': { want: 'a light y, as in yes', got: 'a j, as in job' },
  w: { want: 'a w made only with your lips', got: 'a g or a b' },
  'h-x': { want: 'a gentle h, just a breath', got: 'a rough, scratchy sound' },
  r: { want: 'the English r, without touching the roof of your mouth', got: 'a tapped r' },
  'ng-n': { want: 'the ng sound, at the back of your mouth', got: 'a plain n' },
  'h-drop': { want: 'a breathy h at the start' },
  'ed-deletion': { want: 'the little t or d sound of the ed ending' },
  's-ending-deletion': { want: 'the s at the end' },
  'final-stop-deletion': { want: 'the last consonant' },
  'final-deletion': { want: 'the last consonant' },
  'ed-syllable': { want: 'the ed ending without an extra syllable' },
  'prothetic-e': { want: 'to start straight on the s, with no vowel before it' },
};

const EXTRA = new Set(['ed-syllable', 'prothetic-e']);

const pick = (options: readonly string[], n: number) => options[n % options.length]!;

/** @param n any counter, for variety. */
export function correction(word: string, confusionId: string, chunk: string, n: number): string {
  const sound = SOUNDS[confusionId] ?? { want: 'a clearer sound' };
  const problem =
    sound.got ? pick([
      `In "${word}", I heard ${sound.got}. It needs ${sound.want}.`,
      `Quick tip on "${word}". It sounded like ${sound.got}, but we want ${sound.want}.`,
      `Let's polish "${word}". Instead of ${sound.got}, try ${sound.want}.`,
    ], n)
    : EXTRA.has(confusionId) ? pick([
      `In "${word}", I heard an extra vowel. Try ${sound.want}.`,
      `Quick tip on "${word}". Remember ${sound.want}.`,
    ], n)
    : pick([
      `In "${word}", I didn't hear ${sound.want}.`,
      `Quick tip on "${word}". Don't lose ${sound.want}.`,
    ], n);
  return `${problem} ${pick(['Say after me:', 'Now you try:', 'Repeat with me:'], n)} ${chunk}.`;
}

// Never "that was right": most mistakes go undetected, so only say what was not heard.
export const praise = (n: number) =>
  pick([
    "Good, I didn't hear that problem this time.",
    "Nice, this time I didn't catch that mistake.",
    "Okay, that one didn't show up this time.",
  ], n);

export const retry = (chunk: string, n: number) =>
  `${pick(['Almost. One more time.', 'Good try. Once more.'], n)} ${chunk}.`;

/** Neither praise nor blame when the recording does not settle it. */
export const unsure = (chunk: string) => `I couldn't tell for sure. Listen once more and let's move on. ${chunk}.`;

export const moveOn = (n: number) =>
  pick(["That one takes practice. We'll come back to it.", "No worries, it's a tricky one. Let's keep chatting."], n);

export const didNotCatch = (n: number) =>
  pick(["Sorry, I didn't catch that. Could you say it again?", "Sorry, I missed that. One more time, please?"], n);

export const wrapUp = (words: string[]) =>
  words.length === 0
    ? "That was a good chat. I can only spot a few kinds of mistakes, so that doesn't mean everything was right."
    : `That was a good chat. Before you go, practise these: ${words.join(', ')}. You'll find them in the summary.`;
