import { readFileSync } from 'node:fs';
import { z } from 'zod';

const thresholds = z.strictObject({
  errorLlr: z.number(),
  doubtLlr: z.number(),
  gopError: z.number().max(0),
  gopDoubt: z.number().max(0),
  insertionMassMin: z.number().positive(),
});

/** Thresholds of the context-free pass over one word. */
const cropThresholds = z.strictObject({
  errorLlr: z.number(),
  gopError: z.number().max(0),
  /** The least the full-sentence view must lean to the confusion before the crop may accuse. */
  supportLlr: z.number(),
});

/** Thresholds measured on annotated recordings of real speakers. */
const calibration = z.strictObject({
  corpus: z.string().min(1),
  licence: z.string().min(1),
  date: z.string().min(1),
  fitSpeakers: z.array(z.string()).min(1),
  testSpeakers: z.array(z.string()).min(1),
  comment: z.string().optional(),
  /** The least the full-sentence view must lean to the confusion before the crop may accuse. */
  supportLlr: z.number(),
  rules: z.record(
    z.string(),
    z.strictObject({ calibrated: z.literal(true), errorLlr: z.number(), cropErrorLlr: z.number() }),
  ),
});

export const scoringConfigSchema = z.object({
  version: z.string().min(1),
  calibrated: z.boolean(),
  /** Below either limit there is too little context for a reliable error. */
  shortContext: z.strictObject({ minWords: z.number().int().nonnegative(), minPhones: z.number().int().nonnegative() }),
  defaults: thresholds,
  /**
   * When present, only the confusions listed in its rules can ever be an error. Absent means an
   * unrestricted engine (tests and threshold fitting).
   */
  calibration: calibration.optional(),
  /** Extra evidence asked for in conversation, where the transcript itself may be wrong. */
  conversation: z
    .strictObject({
      extraLlr: z.number().nonnegative(),
      maxBadFraction: z.number().min(0).max(1),
      /**
       * Confusions never reported as errors in a conversation turn: the recogniser invents or changes
       * the very thing they are about. Repetitions and practice, with a known text, keep them.
       */
      unconfirmable: z.array(z.string()).default([]),
    })
    .default({ extraLlr: 1.5, maxBadFraction: 0.5, unconfirmable: [] }),
  /**
   * Second pass: the model hears the word without the sentence, so it cannot "correct" it from
   * context. Each word costs one more inference, hence the limits. Its thresholds live here and
   * not in `defaults` so that an older build can still read the file.
   */
  crop: z.strictObject({
    enabled: z.boolean(),
    marginMs: z.number().int().nonnegative(),
    /** Neighbouring sounds of other words that may absorb what leaks into the crop. */
    contextSounds: z.number().int().min(0).max(3),
    maxWords: z.number().int().positive(),
    conversationMaxWords: z.number().int().positive(),
    ...cropThresholds.shape,
    confusions: z.record(z.string(), cropThresholds.partial()).default({}),
  }),
  confusions: z.record(z.string(), thresholds.partial()),
});

export type ScoringConfig = z.infer<typeof scoringConfigSchema>;
export type Thresholds = z.infer<typeof thresholds> & {
  cropErrorLlr: number;
  cropGopError: number;
  cropSupportLlr: number;
};

export function loadScoringConfig(path: string): ScoringConfig {
  return scoringConfigSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/** Whether this confusion is allowed to be reported as an error at all. */
export const canAccuse = (config: ScoringConfig, confusionId: string): boolean =>
  !config.calibration || Object.hasOwn(config.calibration.rules, confusionId);

export function thresholdsFor(config: ScoringConfig, confusionId: string): Thresholds {
  const override = Object.entries(config.confusions[confusionId] ?? {}).filter(([, v]) => v !== undefined);
  const crop = { ...config.crop, ...config.crop.confusions[confusionId] };
  const rule = config.calibration?.rules[confusionId];
  return {
    ...config.defaults,
    ...Object.fromEntries(override),
    cropErrorLlr: crop.errorLlr,
    cropGopError: crop.gopError,
    cropSupportLlr: crop.supportLlr,
    // A measured rule replaces the hand-picked llr thresholds; the second signals stay.
    ...(rule ? { errorLlr: rule.errorLlr, cropErrorLlr: rule.cropErrorLlr, cropSupportLlr: config.calibration!.supportLlr } : {}),
  };
}
