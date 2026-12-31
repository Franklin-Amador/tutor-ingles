/**
 * Keeps model outputs on disk, keyed by a hash of the exact input, so that running an evaluation
 * again (or changing thresholds) does not repeat the inference. Each model has its own entries. The
 * folder belongs outside the project: its contents derive from the recordings.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AcousticModel, Logits } from '../../server/pronunciation/acoustic/types.js';
import { join } from 'node:path';

/** The model the app ships with; caches written before this keying are stamped with its size. */
const SHIPPED = 'dba0d3a0781b0d746619304dbfe57feae4ffd3273a77726be3f5bcc0c6b0e3fd';

export interface ModelStamp {
  sha256: string;
  /** Older markers that are known to mean this same model. */
  aliases: string[];
}

/** Identifies a model by its contents: two models of the same size must not share outputs. */
export async function modelStamp(path: string): Promise<ModelStamp> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  const sha256 = hash.digest('hex');
  return { sha256, aliases: sha256 === SHIPPED ? [String(statSync(path).size)] : [] };
}

export function cachedModel(model: AcousticModel, directory: string, stamp: ModelStamp): AcousticModel {
  mkdirSync(directory, { recursive: true });
  const marker = join(directory, 'model.txt');
  if (!existsSync(marker)) writeFileSync(marker, stamp.sha256);
  const owner = readFileSync(marker, 'utf8').trim();
  const folder = owner === stamp.sha256 || stamp.aliases.includes(owner) ? directory : join(directory, stamp.sha256);
  mkdirSync(folder, { recursive: true });
  return {
    vocab: model.vocab,
    simulated: model.simulated,
    async infer(samples, expected): Promise<Logits> {
      const key = createHash('sha1').update(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
      const file = join(folder, `${key.digest('hex')}.f32`);
      if (existsSync(file)) {
        const data = new Float32Array(new Uint8Array(readFileSync(file)).buffer);
        return { frames: data.length / model.vocab.size, data };
      }
      const out = await model.infer(samples, expected);
      const part = `${file}.${process.pid}.part`;
      writeFileSync(part, Buffer.from(out.data.buffer, out.data.byteOffset, out.data.byteLength));
      try {
        renameSync(part, file);
      } catch (error) {
        // Another process got there first and may be reading it (Windows refuses to replace it then).
        if (!existsSync(file)) throw error;
        rmSync(part, { force: true });
      }
      return out;
    },
  };
}
