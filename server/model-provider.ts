/** Lazy access to the acoustic model. The simulated one is only used when asked for explicitly. */
import { join } from 'node:path';
import { isInstalled } from './model-files.js';
import { createFakeModel } from './pronunciation/acoustic/fake.js';
import type { AcousticModel } from './pronunciation/acoustic/types.js';

export interface ModelProvider {
  readonly directory: string;
  readonly simulated: boolean;
  installed(): boolean;
  error(): string | null;
  /** null when the model is not available. */
  get(): Promise<AcousticModel | null>;
  /** Frees the model's memory; the next get() loads it again. */
  unload(): Promise<void>;
}

export function createModelProvider(directory: string, simulated: boolean): ModelProvider {
  let loading: Promise<AcousticModel> | null = null;
  let failure: string | null = null;
  return {
    directory,
    simulated,
    installed: () => isInstalled(directory),
    error: () => failure,
    async unload() {
      const current = loading;
      loading = null;
      await (await current?.catch(() => null))?.release?.();
    },
    async get() {
      if (simulated) return createFakeModel();
      if (!isInstalled(directory)) return null;
      loading ??= import('./pronunciation/acoustic/onnx.js').then((m) =>
        m.loadOnnxModel(join(directory, 'model_int8.onnx'), join(directory, 'vocab.json')),
      );
      try {
        const model = await loading;
        failure = null;
        return model;
      } catch (error) {
        loading = null;
        failure = `No se pudo cargar el modelo: ${error instanceof Error ? error.message : String(error)}`;
        console.error(failure);
        return null;
      }
    },
  };
}
