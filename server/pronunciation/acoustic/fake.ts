/** Deterministic simulated model for tests and UI development. Its results mean nothing. */
import { RULES_BY_ID } from '../rules/spanish-l1.js';
import type { AcousticModel, Logits } from './types.js';
import { parseVocab, type Vocab } from './vocab.js';

export const FAKE_TOKENS = [
  '<pad>', 'p', 'b', 't', 'd', 'k', 'ɡ', 'f', 'v', 'θ', 'ð', 's', 'z', 'ʃ', 'ʒ', 'tʃ', 'dʒ', 'h', 'ɦ', 'x',
  'm', 'n', 'ŋ', 'l', 'ɫ', 'ɹ', 'r', 'ɾ', 'ʔ', 'β', 'w', 'j', 'iː', 'i', 'ɪ', 'ᵻ', 'ɨ', 'e', 'ɛ', 'æ', 'a',
  'ʌ', 'ɐ', 'ə', 'ɚ', 'ɜː', 'ɑː', 'ɑ', 'ɒ', 'ɔː', 'ɔ', 'o', 'oʊ', 'əʊ', 'ʊ', 'uː', 'u', 'eɪ', 'aɪ', 'aʊ',
  'ɔɪ', 'əl', 'ɑːɹ', 'ɔːɹ', 'oːɹ', 'ɛɹ', 'ɪɹ', 'ʊɹ',
];

export function fakeVocab(): Vocab {
  return parseVocab(Object.fromEntries(FAKE_TOKENS.map((t, i) => [t, i])));
}

export interface Frame {
  /** Token -> probability; the remainder is spread over every other token. */
  [token: string]: number;
}

/** Builds logits (log probabilities) from a per-frame description. */
export function logitsFromFrames(vocab: Vocab, frames: Frame[]): Logits {
  const data = new Float32Array(frames.length * vocab.size);
  frames.forEach((frame, t) => {
    const listed = Object.entries(frame);
    const used = listed.reduce((sum, [, p]) => sum + p, 0);
    const rest = Math.max(1 - used, 1e-6) / (vocab.size - listed.length);
    data.fill(Math.log(rest), t * vocab.size, (t + 1) * vocab.size);
    for (const [token, p] of listed) {
      const id = vocab.id(token);
      if (id === undefined) throw new Error(`Token not in vocabulary: ${token}`);
      data[t * vocab.size + id] = Math.log(p);
    }
  });
  return { frames: frames.length, data };
}

/** Script: each token takes two frames at `p`, separated by blank frames. */
export function framesForTokens(tokens: readonly string[], p = 0.95): Frame[] {
  const blank: Frame = { '<pad>': 0.99 };
  const frames: Frame[] = [blank, blank];
  for (const token of tokens) frames.push({ [token]: p }, { [token]: p }, blank);
  frames.push(blank);
  return frames;
}

/** Rule to simulate, by the expected token that triggers it, in order of preference. */
const DEMO_CONFUSIONS = [
  ['ih-iy', 'ɪ'], ['ae', 'æ'], ['th', 'θ'], ['v-b', 'v'], ['z-s', 'z'], ['sh-ch', 'ʃ'],
] as const;

/** Emits the expected tokens, replacing the first one that has a typical Spanish confusion. */
export function createFakeModel(): AcousticModel {
  const vocab = fakeVocab();
  return {
    vocab,
    simulated: true,
    async infer(samples, expected) {
      const tokens = [...expected];
      for (const [ruleId, token] of DEMO_CONFUSIONS) {
        const i = tokens.indexOf(token);
        if (i < 0) continue;
        tokens[i] = RULES_BY_ID.get(ruleId)!.alternatives[0]![0]!;
        break;
      }
      const frames = framesForTokens(tokens);
      // Spread over the real duration so segment playback in the UI is meaningful.
      const total = Math.max(frames.length, Math.floor(samples.length / 320));
      const stretched = Array.from({ length: total }, (_, t) => frames[Math.floor((t * frames.length) / total)]!);
      return logitsFromFrames(vocab, stretched);
    },
  };
}
