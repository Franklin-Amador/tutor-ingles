/**
 * Conversation can ask for stricter evidence than reading practice (conversation.extraLlr): the text comes from speech
 * recognition and may be wrong. Note the limit: if recognition writes "sheep" for a
 * mispronounced "ship", nothing here can notice it.
 */
import type { ScoredAssessment } from '../../shared/tutor.js';
import type { Correction, WordResult } from '../../shared/types.js';
import type { ScoringConfig } from '../pronunciation/config.js';
import type { Chunk } from './chunk.js';

export function strictConfig(config: ScoringConfig): ScoringConfig {
  const extra = config.conversation.extraLlr;
  const raise = <T extends { errorLlr?: number | undefined }>(byId: Record<string, T>) =>
    Object.fromEntries(
      Object.entries(byId).map(([id, t]) => [id, t.errorLlr === undefined ? t : { ...t, errorLlr: t.errorLlr + extra }]),
    );
  return {
    ...config,
    crop: {
      ...config.crop,
      maxWords: config.crop.conversationMaxWords,
      errorLlr: config.crop.errorLlr + extra,
      confusions: raise(config.crop.confusions),
    },
    defaults: { ...config.defaults, errorLlr: config.defaults.errorLlr + extra },
    calibration: config.calibration && {
      ...config.calibration,
      // Only listed confusions can be errors, so leaving one out keeps it at "dudoso".
      rules: Object.fromEntries(
        Object.entries(config.calibration.rules)
          .filter(([id]) => !config.conversation.unconfirmable.includes(id))
          .map(([id, r]) => [id, { ...r, errorLlr: r.errorLlr + extra, cropErrorLlr: r.cropErrorLlr + extra }]),
      ),
    },
    confusions: raise(config.confusions),
  };
}

export interface Review {
  words: WordResult[];
  candidates: Correction[];
  /** Words that were probably transcribed wrongly. */
  suspicious: Set<number>;
  /** Half or more of the sentence is not ok: do not ask the user to repeat that sentence. */
  unreliable: boolean;
}

const badPhones = (word: WordResult) => word.phones.filter((p) => p.status !== 'ok').length;

const doubted = (word: WordResult): WordResult => ({
  ...word,
  status: 'dudoso',
  phones: word.phones.map((p) => (p.status === 'error' ? { ...p, status: 'dudoso' as const, heard: null } : p)),
});

/** A word where most sounds look wrong was probably transcribed wrongly, not mispronounced. */
export function review(result: ScoredAssessment, maxBadFraction: number): Review {
  const suspicious = new Set<number>();
  const words = result.words.map((word, index): WordResult => {
    const bad = badPhones(word);
    if (bad < 2 || bad <= maxBadFraction * word.phones.length) return word;
    suspicious.add(index);
    return doubted(word);
  });
  const unreliable = words.filter((w) => w.status !== 'ok').length * 2 >= words.length;
  // In an unreliable sentence a word is only believed if the rest of it sounds as expected.
  const trusted = (index: number) => {
    const word = words[index]!;
    return !suspicious.has(index) && (!unreliable || (badPhones(word) <= 1 && word.phones.length - badPhones(word) >= 2));
  };
  const all = result.main ? [result.main, ...result.secondary] : [];
  return {
    words: words.map((w, i) => (w.status === 'error' && !trusted(i) ? doubted(w) : w)),
    candidates: all.filter((c) => trusted(c.wordIndex)),
    suspicious,
    unreliable,
  };
}

/** A fixed sentence that is right whatever the recogniser got wrong around the word. */
export const carrier = (word: string): Chunk => ({ text: `I can say ${word} again`, wordIndex: 3 });

export interface Target {
  confusionId: string;
  /** Dictionary phones of the corrected unit, without stress. */
  sound: string[];
  /** Position of the unit in its word, from 0 to 1. */
  position: number;
}

const plain = (arpabet: readonly string[]) => arpabet.map((p) => p.replace(/\d/g, ''));

export function targetOf(word: WordResult, correction: Correction): Target {
  return {
    confusionId: correction.confusionId,
    sound: plain(word.phones[correction.phoneIndex]?.arpabet ?? []),
    position: correction.phoneIndex / Math.max(1, word.phones.length - 1),
  };
}

export type RepeatVerdict = 'ok' | 'error' | 'unsure';

/**
 * Whether the corrected sound came out this time. The new assessment may have picked another
 * dictionary pronunciation with a different number of units, so the sound is searched for.
 */
export function repeatVerdict(word: WordResult | undefined, target: Target): RepeatVerdict {
  if (!word || word.status === 'no_evaluada') return 'unsure';
  if (word.phones.some((p) => p.status === 'error' && p.confusionId === target.confusionId)) return 'error';
  const distance = (i: number) => Math.abs(i / Math.max(1, word.phones.length - 1) - target.position);
  const nearest = (matches: (sound: string[]) => boolean) =>
    word.phones
      .map((phone, index) => ({ phone, index }))
      .filter(({ phone }) => matches(plain(phone.arpabet)))
      .sort((a, b) => distance(a.index) - distance(b.index))[0]?.phone;
  const phone =
    nearest((s) => s.join(' ') === target.sound.join(' ')) ?? nearest((s) => s.some((p) => target.sound.includes(p)));
  return !phone || phone.status === 'dudoso' ? 'unsure' : phone.status;
}
