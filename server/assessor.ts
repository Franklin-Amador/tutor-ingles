/** Serialised access to the pronunciation model, shared by the HTTP route and the conversation. */
import type { AssessmentResult } from '../shared/types.js';
import type { ModelProvider } from './model-provider.js';
import { assess } from './pronunciation/assess.js';
import type { ScoringConfig } from './pronunciation/config.js';

export interface Assessor {
  /** null when the model is not available. */
  assess(samples: Float32Array, text: string, focus?: string, config?: ScoringConfig): Promise<AssessmentResult | null>;
}

export function createAssessor(provider: ModelProvider, config: ScoringConfig): Assessor {
  // One inference at a time keeps memory bounded.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    assess(samples, text, focus, override) {
      const run = queue.then(async () => {
        const model = await provider.get();
        return model ? assess(model, override ?? config, samples, text, focus) : null;
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
