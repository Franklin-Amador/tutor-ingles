/** PCM16 conversion and chunked resampling for the live microphone. */
import { resample } from './resample.js';

export function floatToPcm16(samples: Float32Array): Int16Array<ArrayBuffer> {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    out[i] = Math.round(s < 0 ? s * 32768 : s * 32767);
  }
  return out;
}

export function pcm16ToFloat(pcm: Int16Array): Float32Array {
  return Float32Array.from(pcm, (v) => v / 32768);
}

/**
 * Resamples a stream in 100 ms blocks, giving the filter 10 ms of real signal on both sides so
 * block edges do not click. Exact for 44.1, 48 and 96 kHz.
 */
export function createStreamResampler(fromRate: number, toRate: number): (input: Float32Array) => Float32Array {
  if (fromRate === toRate) return (input) => input.slice();
  const block = Math.round(fromRate / 10);
  const context = Math.round(fromRate / 100);
  const skip = Math.round(toRate / 100);
  let buffer = new Float32Array(context); // silence before the start
  return (input) => {
    const joined = new Float32Array(buffer.length + input.length);
    joined.set(buffer);
    joined.set(input, buffer.length);
    const blocks: Float32Array[] = [];
    let start = 0;
    while (joined.length - start >= block + 2 * context) {
      const window = joined.subarray(start, start + block + 2 * context);
      blocks.push(resample(window, fromRate, toRate).subarray(skip, skip + toRate / 10));
      start += block;
    }
    buffer = joined.slice(start);
    const out = new Float32Array(blocks.reduce((n, b) => n + b.length, 0));
    blocks.reduce((offset, b) => (out.set(b, offset), offset + b.length), 0);
    return out;
  };
}
