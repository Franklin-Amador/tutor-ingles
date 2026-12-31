import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cachedModel } from '../scripts/lib/logit-cache.js';
import type { AcousticModel } from '../server/pronunciation/acoustic/types.js';

const folder = mkdtempSync(join(tmpdir(), 'logits-'));
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe('logit cache', () => {
  it('goes on when the destination appeared while it was computing', async () => {
    const samples = new Float32Array([0.5, -0.5]);
    const key = createHash('sha1').update(Buffer.from(samples.buffer)).digest('hex');
    const model = {
      vocab: { size: 2 },
      simulated: true,
      infer: async () => {
        // A directory in the way makes the rename fail on every system, like a locked file on Windows.
        mkdirSync(join(folder, `${key}.f32`));
        return { frames: 1, data: new Float32Array([1, 2]) };
      },
    } as unknown as AcousticModel;
    const out = await cachedModel(model, folder, { sha256: 'x', aliases: [] }).infer(samples, []);
    expect(Array.from(out.data)).toEqual([1, 2]);
    expect(readdirSync(folder).filter((f) => f.endsWith('.part'))).toEqual([]);
  });

  it('keeps the outputs of different models apart, even of equal size', async () => {
    const reading = (value: number) =>
      ({ vocab: { size: 1 }, simulated: true, infer: async () => ({ frames: 1, data: new Float32Array([value]) }) }) as unknown as AcousticModel;
    const samples = new Float32Array([1]);
    const first = { sha256: 'aaa', aliases: ['100'] };
    await cachedModel(reading(1), folder, first).infer(samples, []);
    const other = await cachedModel(reading(2), folder, { sha256: 'bbb', aliases: [] }).infer(samples, []);
    expect(other.data[0]).toBe(2);
    expect((await cachedModel(reading(3), folder, first).infer(samples, [])).data[0]).toBe(1);
  });
});
