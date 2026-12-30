import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-node';
import type { AcousticModel } from './types.js';
import { parseVocab } from './vocab.js';

export async function loadOnnxModel(modelPath: string, vocabPath: string): Promise<AcousticModel> {
  const vocab = parseVocab(JSON.parse(readFileSync(vocabPath, 'utf8')));
  // Modest threading and no memory arena: the target machine has 8 GB of RAM.
  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    intraOpNumThreads: 4,
    enableCpuMemArena: false,
  });
  return {
    vocab,
    simulated: false,
    async infer(samples) {
      const input = new ort.Tensor('float32', samples, [1, samples.length]);
      const { logits } = await session.run({ input_values: input });
      if (!logits || logits.dims.length !== 3 || logits.dims[2] !== vocab.size) {
        throw new Error('Unexpected model output shape (does vocab.json match the model?)');
      }
      return { frames: logits.dims[1]!, data: logits.data as Float32Array };
    },
  };
}
