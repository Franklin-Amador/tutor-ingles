import { describe, expect, it } from 'vitest';
import { checkAudio, normalise } from '../server/pronunciation/audio/quality.js';
import { resample } from '../shared/resample.js';
import { WavError, encodeWav, parseWav } from '../shared/wav.js';
import { speech } from './helpers.js';

describe('quality gate', () => {
  const check = (samples: Float32Array) => checkAudio(samples, 16000, 3);

  it('accepts a normal recording', () => expect(check(speech())).toBeNull());
  it('rejects short, silent, clipped and noisy audio', () => {
    expect(check(speech(0.1))).toBe('too_short');
    expect(check(new Float32Array(16000))).toBe('silent');
    expect(check(Float32Array.from(speech(), (s) => Math.max(-1, Math.min(1, s * 20))))).toBe('clipped');
    let seed = 1;
    const noise = Float32Array.from({ length: 16000 }, () => (((seed = (seed * 48271) % 2147483647) / 2147483647) - 0.5) * 0.2);
    expect(check(noise)).toBe('noisy');
  });

  it('normalises to zero mean and unit variance', () => {
    const out = normalise(speech());
    const mean = out.reduce((a, b) => a + b, 0) / out.length;
    expect(mean).toBeCloseTo(0, 3);
    expect(out.reduce((a, b) => a + b * b, 0) / out.length).toBeCloseTo(1, 2);
  });
});

describe('wav', () => {
  const good = () => encodeWav(Float32Array.from([0, 0.5, -0.5]), 16000);
  const patched = (offset: number, value: number, size: 2 | 4 = 2) => {
    const bytes = good();
    const view = new DataView(bytes.buffer);
    if (size === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
    return bytes;
  };

  it('round-trips', () => {
    const wav = parseWav(good());
    expect(wav.sampleRate).toBe(16000);
    expect([...wav.samples].map((s) => Math.round(s * 10) / 10)).toEqual([0, 0.5, -0.5]);
  });

  it.each([
    ['too small', new Uint8Array(10)],
    ['not RIFF', new Uint8Array(64)],
    ['stereo', patched(22, 2)],
    ['float format', patched(20, 3)],
    ['8 bits', patched(34, 8)],
    ['bad rate', patched(24, 0, 4)],
    ['oversized data chunk', patched(40, 0xffffffff, 4)],
    ['oversized fmt chunk', patched(16, 5000, 4)],
    ['odd data size', patched(40, 5, 4)],
    ['truncated', good().subarray(0, 46)],
  ])('rejects malformed input: %s', (_name, bytes) => {
    expect(() => parseWav(bytes)).toThrow(WavError);
  });
});

describe('resample', () => {
  const tone = (hz: number) => Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 48000));
  const rms = (x: Float32Array) => Math.sqrt(x.subarray(500, -500).reduce((a, b) => a + b * b, 0) / (x.length - 1000));

  it('keeps speech frequencies and removes what would alias', () => {
    expect(resample(tone(1000), 48000, 16000).length).toBe(16000);
    expect(rms(resample(tone(1000), 48000, 16000))).toBeCloseTo(Math.SQRT1_2, 2);
    expect(rms(resample(tone(12000), 48000, 16000))).toBeLessThan(0.01);
  });
});
