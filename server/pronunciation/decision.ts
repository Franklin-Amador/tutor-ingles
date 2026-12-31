/** Precision first: an error needs both signals; everything doubtful stays "dudoso". */
import type { Correction, PhoneResult, WordResult, WordStatus } from '../../shared/types.js';
import type { Vocab } from './acoustic/vocab.js';
import { VOWELS, baseOf } from './g2p/arpabet.js';
import { canAccuse, thresholdsFor, type ScoringConfig, type Thresholds } from './config.js';
import type { Word } from './g2p/g2p.js';
import { toIpa, type CandidateEvidence, type ScoredCandidate, type ScoredSlot, type Scoring } from './scoring/score.js';

const FRAME_MS = 20;
const CAPPED_BEFORE_CONSONANT = new Set(['final-stop-deletion', 'ed-deletion']);
const round = (x: number) => Math.round(x * 100) / 100;

/**
 * Words with a weak and a strong form ("at" /ət/ or /æt/): both are correct English, so a vowel
 * difference in them is never an error, at most a doubt.
 */
const FUNCTION_WORDS = new Set(
  ('a am an and are as at be been but by can could do does for from had has have he her him his i in into is it ' +
    'its me must my nor not of on or our shall she should so some than that the their them then there these they ' +
    'this those to us was we were what when where which who will with would you your').split(' '),
);
export const isFunctionWord = (word: string) => FUNCTION_WORDS.has(word.toLowerCase().replace(/[^a-z']/g, ''));

/**
 * How far past its threshold a candidate is; negative means not an error. The sentence view and
 * the word-only view can each accuse, but the latter only with some support from the former.
 * Shared with the evaluation script, which fits these thresholds.
 */
export function errorMargin(candidate: CandidateEvidence, t: Thresholds, support = candidate.llr): number {
  const sentence = candidate.secondSignal ? candidate.llr - t.errorLlr : -Infinity;
  const { crop } = candidate;
  const word = crop?.secondSignal && support >= t.cropSupportLlr ? crop.llr - t.cropErrorLlr : -Infinity;
  return Math.max(sentence, word);
}

export function decidePhone(
  vocab: Vocab,
  scored: ScoredSlot,
  config: ScoringConfig,
  shortContext = false,
  functionWord = false,
): PhoneResult {
  const unit = scored.slot.unit!;
  const weakVowel = functionWord && VOWELS.has(baseOf(unit.arpabet[0]!));
  // The sentence view's support for a confusion is that of its best candidate.
  const support = new Map<string, number>();
  for (const c of scored.candidates) {
    const id = c.candidate.rule.id;
    support.set(id, Math.max(support.get(id) ?? -Infinity, c.llr));
  }
  const margin = (c: ScoredCandidate) =>
    errorMargin(c, thresholdsFor(config, c.candidate.rule.id), support.get(c.candidate.rule.id));
  /** Places where a confusion is never an error, whatever its scores. */
  const blocked = ({ candidate: { rule } }: ScoredCandidate): boolean =>
    scored.nearWildcard ||
    // "r" is the consonant of a merged vowel+R unit, not its vowel.
    (weakVowel && rule.kind === 'substitution' && rule.id !== 'r') ||
    (scored.mergesWithNext && rule.kind === 'deletion') ||
    // Voicing that follows the next consonant is normal connected speech ("please sit").
    (rule.id === 'z-s' && scored.nextOnset === 'voiceless') ||
    (rule.id === 's-z' && scored.nextOnset === 'voiced') ||
    (scored.nextStartsWithConsonant && CAPPED_BEFORE_CONSONANT.has(rule.id));
  const failing = scored.candidates
    .filter((c) => canAccuse(config, c.candidate.rule.id) && margin(c) >= 0 && !blocked(c))
    .sort((a, b) => margin(b) - margin(a))[0];
  const doubtful =
    scored.candidates.some((c) => {
      const t = thresholdsFor(config, c.candidate.rule.id);
      return (
        c.llr >= t.doubtLlr ||
        (!!c.crop && c.crop.llr >= t.cropErrorLlr && support.get(c.candidate.rule.id)! >= t.cropSupportLlr)
      );
    }) ||
    scored.gop <= config.defaults.gopDoubt;
  // Without enough context the model is unreliable: an apparent error is only a doubt.
  const status = failing ? (shortContext ? 'dudoso' : 'error') : doubtful ? 'dudoso' : 'ok';

  const result: PhoneResult = {
    expected: unit.realisations[0]!.join(''),
    arpabet: unit.arpabet,
    heard: status === 'ok' ? toIpa(vocab, scored.slot.chosen) : null,
    status,
    scores: {
      llr: scored.candidates.length ? round(Math.max(...scored.candidates.map((c) => c.llr))) : null,
      gop: round(scored.gop),
      candidates: scored.candidates.map((c) => ({
        confusionId: c.candidate.rule.id,
        llr: round(c.llr),
        secondSignal: c.secondSignal,
        heard: toIpa(vocab, c.candidate.tokens),
        ...(blocked(c) ? { blocked: true as const } : {}),
        ...(c.crop ? { crop: { llr: round(c.crop.llr), secondSignal: c.crop.secondSignal, gop: round(c.crop.gop) } } : {}),
      })),
    },
    startMs: scored.startFrame * FRAME_MS,
    endMs: scored.endFrame * FRAME_MS,
  };
  if (failing && status === 'error') {
    const { rule, tokens } = failing.candidate;
    Object.assign(result, {
      heard: toIpa(vocab, tokens),
      confusionId: rule.id,
      title: rule.title,
      tip: rule.tip,
      examples: rule.examples,
    });
  }
  return result;
}

export const bareWord = (w: string) => w.toLowerCase().replace(/[^\p{L}']/gu, '');

export function decide(
  vocab: Vocab,
  words: Word[],
  scoring: Scoring,
  config: ScoringConfig,
  options: { shortContext: boolean; focus?: string | undefined },
): { words: WordResult[]; main: Correction | null; secondary: Correction[] } {
  const focus = options.focus ? bareWord(options.focus) : null;
  const corrections: (Correction & { impact: number; llr: number; inFocus: boolean })[] = [];
  const results = words.map((word, wordIndex): WordResult => {
    const slots = scoring.slots.filter((s) => s.slot.wordIndex === wordIndex && s.slot.unit);
    const phones = slots.map((s) => decidePhone(vocab, s, config, options.shortContext, isFunctionWord(word.text)));
    phones.forEach((phone, phoneIndex) => {
      if (phone.status !== 'error') return;
      const best = slots[phoneIndex]!.candidates.find((c) => c.candidate.rule.id === phone.confusionId)!;
      corrections.push({
        wordIndex,
        phoneIndex,
        word: word.text,
        expected: phone.expected,
        heard: phone.heard!,
        confusionId: phone.confusionId!,
        title: phone.title!,
        tip: phone.tip!,
        examples: phone.examples!,
        impact: best.candidate.rule.impact,
        llr: best.llr,
        inFocus: bareWord(word.text) === focus,
      });
    });
    const status: WordStatus =
      phones.length === 0 ? 'no_evaluada'
      : phones.some((p) => p.status === 'error') ? 'error'
      : phones.some((p) => p.status === 'dudoso') ? 'dudoso'
      : 'ok';
    return {
      text: word.text,
      status,
      phones,
      startMs: phones[0]?.startMs ?? null,
      endMs: phones[phones.length - 1]?.endMs ?? null,
    };
  });
  const ranked: Correction[] = corrections
    .sort((a, b) => Number(b.inFocus) - Number(a.inFocus) || b.impact - a.impact || b.llr - a.llr)
    .map(({ impact: _impact, llr: _llr, inFocus: _inFocus, ...correction }) => correction);
  return { words: results, main: ranked[0] ?? null, secondary: ranked.slice(1) };
}
