/** Audio + target text -> assessment. */
import { LIMITS, type AssessmentResult, type RejectReason, type ThresholdsInfo } from '../../shared/types.js';
import type { AcousticModel } from './acoustic/types.js';
import { checkAudio, normalise } from './audio/quality.js';
import type { ScoringConfig } from './config.js';
import { logSoftmax } from './ctc.js';
import { bareWord, decide, isFunctionWord } from './decision.js';
import { g2p } from './g2p/g2p.js';
import { cropWords, scoreCrops } from './scoring/crop.js';
import { isMismatch } from './scoring/mismatch.js';
import { scoreUtterance } from './scoring/score.js';
import { AlignmentError } from './scoring/slots.js';

export class TextError extends Error {}

const MESSAGES: Record<RejectReason, string> = {
  too_short: 'La grabación es demasiado corta. Graba de nuevo y di la frase completa.',
  silent: 'Casi no se oye nada. Acércate al micrófono y graba de nuevo.',
  clipped: 'El audio está saturado. Aléjate un poco del micrófono y graba de nuevo.',
  noisy: 'Hay demasiado ruido de fondo. Busca un sitio más silencioso y graba de nuevo.',
  mismatch: 'Lo que oigo se aleja demasiado del texto. Comprueba que lees la frase mostrada, dila despacio y graba de nuevo.',
};

export const thresholdsInfo = (config: ScoringConfig): ThresholdsInfo => ({
  version: config.version,
  calibrated: config.calibrated,
  ...(config.calibration
    ? {
        reliable: Object.keys(config.calibration.rules),
        reliableInConversation: Object.keys(config.calibration.rules).filter(
          (id) => !config.conversation.unconfirmable.includes(id),
        ),
      }
    : {}),
});

export async function assess(
  model: AcousticModel,
  config: ScoringConfig,
  samples: Float32Array,
  text: string,
  focus?: string,
): Promise<AssessmentResult> {
  const words = g2p(text);
  if (!words.some((w) => w.variants.length > 0)) {
    throw new TextError('Ninguna palabra del texto está en el diccionario de pronunciación.');
  }
  const meta = { simulated: model.simulated, thresholds: thresholdsInfo(config) };
  const rejected = (reason: RejectReason): AssessmentResult => ({ kind: 'rejected', reason, message: MESSAGES[reason], ...meta });

  const phoneCount = words.reduce((n, w) => n + (w.variants[0]?.length ?? 0), 0);
  const problem = checkAudio(samples, LIMITS.sampleRate, phoneCount);
  if (problem) return rejected(problem);

  const expected = words.flatMap((w) => w.variants[0]?.flatMap((u) => u.realisations[0]!) ?? []);
  const logits = await model.infer(normalise(samples), expected);
  const lp = logSoftmax(logits.data, logits.frames, model.vocab.size);
  if (isMismatch(lp, model.vocab, words)) return rejected('mismatch');
  try {
    const scoring = scoreUtterance(lp, model.vocab, words, config);
    const evaluated = words.filter((w) => w.variants.length > 0);
    const arpabetCount = evaluated.reduce((n, w) => n + w.variants[0]!.reduce((m, u) => m + u.arpabet.length, 0), 0);
    const shortContext =
      evaluated.length < config.shortContext.minWords || arpabetCount < config.shortContext.minPhones;
    // With too little context nothing is reported as an error anyway.
    if (config.crop.enabled && !shortContext) {
      const focused = focus ? bareWord(focus) : null;
      const chosen = cropWords(scoring.slots, config, (i) => isFunctionWord(words[i]!.text)).map((w) => ({
        ...w,
        focus: bareWord(words[w.wordIndex]!.text) === focused,
      }));
      await scoreCrops(model, config, samples, scoring, chosen);
    }
    const decided = decide(model.vocab, words, scoring, config, { shortContext, focus });
    return { kind: 'scored', ...decided, shortContext, ...meta };
  } catch (error) {
    if (error instanceof AlignmentError) return rejected('too_short');
    throw error;
  }
}
