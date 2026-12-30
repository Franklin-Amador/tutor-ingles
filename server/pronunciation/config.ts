import { readFileSync } from 'node:fs';
import { z } from 'zod';

const thresholds = z.strictObject({
  errorLlr: z.number(),
  doubtLlr: z.number(),
  gopError: z.number().max(0),
  gopDoubt: z.number().max(0),
  insertionMassMin: z.number().positive(),
});

export const scoringConfigSchema = z.object({
  version: z.string().min(1),
  calibrated: z.boolean(),
  /** Below either limit there is too little context for a reliable error. */
  shortContext: z.strictObject({ minWords: z.number().int().nonnegative(), minPhones: z.number().int().nonnegative() }),
  defaults: thresholds,
  confusions: z.record(z.string(), thresholds.partial()),
});

export type ScoringConfig = z.infer<typeof scoringConfigSchema>;
export type Thresholds = z.infer<typeof thresholds>;

export function loadScoringConfig(path: string): ScoringConfig {
  return scoringConfigSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export function thresholdsFor(config: ScoringConfig, confusionId: string): Thresholds {
  const override = Object.entries(config.confusions[confusionId] ?? {}).filter(([, v]) => v !== undefined);
  return { ...config.defaults, ...Object.fromEntries(override) };
}
