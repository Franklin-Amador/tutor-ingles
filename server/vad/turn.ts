/** Decides where the user's turn starts and ends from per-window speech flags. */
import { LIMITS } from '../../shared/types.js';
import { WINDOW } from './types.js';

const RATE = LIMITS.sampleRate;
const PRE_ROLL = 0.3 * RATE;
/** Kept after the last speech: the rest of the end-of-turn silence only slows the models down. */
const POST_ROLL = 0.3 * RATE;
const MIN_SPEECH = 0.25 * RATE;
const MAX = LIMITS.maxSeconds * RATE;

export function createTurnDetector(silenceMs: () => number) {
  let chunks: Float32Array[] = [];
  let length = 0; // samples currently held
  let dropped = 0; // samples discarded from the front
  let windows = 0;
  let speechStart = -1;
  let speechEnd = -1;
  let speech = 0;
  let silence = 0;

  function reset(): void {
    chunks = [];
    length = dropped = windows = speech = silence = 0;
    speechStart = speechEnd = -1;
  }

  function take(): Float32Array {
    const all = new Float32Array(length);
    chunks.reduce((offset, c) => (all.set(c, offset), offset + c.length), 0);
    const from = speechStart < 0 ? 0 : Math.max(0, speechStart - PRE_ROLL - dropped);
    const to = speechEnd < 0 ? length : Math.min(length, speechEnd + POST_ROLL - dropped);
    reset();
    return all.slice(from, Math.min(to, from + MAX));
  }

  return {
    reset,
    /** Returns the finished utterance, or null while the turn goes on. */
    push(samples: Float32Array, flags: boolean[]): Float32Array | null {
      chunks.push(samples);
      length += samples.length;
      // Without speech, keep only a short history so waiting costs no memory.
      while (speechStart < 0 && chunks.length > 1 && length - chunks[0]!.length >= 5 * RATE) {
        length -= chunks[0]!.length;
        dropped += chunks.shift()!.length;
      }
      for (const flag of flags) {
        const at = windows++ * WINDOW;
        if (flag) {
          if (speechStart < 0) speechStart = at;
          speech += WINDOW;
          speechEnd = at + WINDOW;
          silence = 0;
        } else if (speechStart >= 0) {
          silence += WINDOW;
          if (silence >= (silenceMs() / 1000) * RATE) {
            if (speech >= MIN_SPEECH) return take();
            // A click or a cough: forget it.
            speechStart = speechEnd = -1;
            speech = silence = 0;
          }
        }
      }
      return speechStart >= 0 && length + dropped - speechStart >= MAX ? take() : null;
    },
    /** The "He terminado" button: whatever was captured, even if the VAD heard nothing. */
    finish(): Float32Array | null {
      return length >= MIN_SPEECH ? take() : null;
    },
  };
}
