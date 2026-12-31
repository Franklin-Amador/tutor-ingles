/**
 * Writes, for every sound of a corpus and every confusion that applies to it, the evidence the frozen
 * model gives plus the expert's verdict: the training data of the "second opinion" model. The output
 * derives from the recordings, so it goes outside the project.
 *
 * Usage: tsx scripts/train/features.ts --corpus l2arctic|epadb --out <file.jsonl> [--final]
 * Without --final only calibration speakers are read; the test speakers stay unopened.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createModelProvider } from '../../server/model-provider.js';
import { modelDirectory, projectRoot } from '../../server/paths.js';
import { checkAudio, normalise } from '../../server/pronunciation/audio/quality.js';
import { loadScoringConfig } from '../../server/pronunciation/config.js';
import { logSoftmax, type LogProbs } from '../../server/pronunciation/ctc.js';
import { decide, isFunctionWord } from '../../server/pronunciation/decision.js';
import { VOWELS, baseOf } from '../../server/pronunciation/g2p/arpabet.js';
import { g2p } from '../../server/pronunciation/g2p/g2p.js';
import { cropWords, scoreCrops } from '../../server/pronunciation/scoring/crop.js';
import { isMismatch } from '../../server/pronunciation/scoring/mismatch.js';
import { mass, scoreUtterance, type ScoredCandidate, type ScoredSlot } from '../../server/pronunciation/scoring/score.js';
import { AlignmentError, nextSpan, previousSpan, withWildcard } from '../../server/pronunciation/scoring/slots.js';
import { resample } from '../../shared/resample.js';
import { LIMITS, type PhoneResult } from '../../shared/types.js';
import { parseWav } from '../../shared/wav.js';
import { matchLabels } from '../lib/eval.js';
import { cachedModel, modelStamp } from '../lib/logit-cache.js';
import { parseManifest } from '../lib/manifest.js';

const { values } = parseArgs({
  options: { corpus: { type: 'string' }, out: { type: 'string' }, final: { type: 'boolean', default: false } },
});
const CORPORA: Record<string, { folder: string; logits: string }> = {
  l2arctic: { folder: 'l2arctic/corpus', logits: '../logits' },
  epadb: { folder: 'epadb', logits: 'logits' },
};
const corpus = CORPORA[values.corpus ?? ''];
if (!corpus || !values.out) throw new Error('Uso: --corpus l2arctic|epadb --out <file.jsonl> [--final]');
const folder = join(homedir(), 'english-data', corpus.folder);
const split = values.final ? 'test' : 'calibration';
const entries = parseManifest(readFileSync(join(folder, 'manifest.jsonl'), 'utf8')).filter((e) => e.split === split);

const loaded = await createModelProvider(modelDirectory(), false).get();
if (!loaded) throw new Error('El modelo no está instalado.');
const model = cachedModel(loaded, resolve(folder, corpus.logits), await modelStamp(join(modelDirectory(), 'model_int8.onnx')));
const config = loadScoringConfig(join(projectRoot(), 'config', 'scoring.json'));

const CONSONANT_CLASS: Record<string, string> = {
  P: 'stop-', T: 'stop-', K: 'stop-', B: 'stop+', D: 'stop+', G: 'stop+', F: 'fric-', TH: 'fric-', S: 'fric-',
  SH: 'fric-', HH: 'fric-', CH: 'fric-', V: 'fric+', DH: 'fric+', Z: 'fric+', ZH: 'fric+', JH: 'fric+',
  M: 'nasal', N: 'nasal', NG: 'nasal', L: 'liquid', R: 'liquid', W: 'glide', Y: 'glide',
};
const CLASSES = ['none', 'vowel', 'stop-', 'stop+', 'fric-', 'fric+', 'nasal', 'liquid', 'glide'];
const classOf = (phone: string | undefined) =>
  phone === undefined ? 'none' : VOWELS.has(baseOf(phone)) ? 'vowel' : (CONSONANT_CLASS[baseOf(phone)] ?? 'none');

/** Per-frame statistics of the expected and the alternative tokens over the frames of one sound. */
function frameStats(lp: LogProbs, from: number, to: number, expected: number[], other: number[], blank: number) {
  let n = 0;
  const sum = { expected: 0, other: 0, blank: 0, entropy: 0 };
  const max = { expected: 0, other: 0 };
  for (let t = Math.max(0, from); t <= Math.min(lp.frames - 1, to); t++, n++) {
    const p = (id: number) => Math.exp(lp.data[t * lp.vocab + id]!);
    const e = Math.min(1, expected.reduce((s, id) => s + p(id), 0));
    const o = Math.min(1, other.reduce((s, id) => s + p(id), 0));
    sum.expected += e;
    sum.other += o;
    sum.blank += p(blank);
    for (let v = 0; v < lp.vocab; v++) {
      const x = p(v);
      if (x > 1e-8) sum.entropy -= x * Math.log(x);
    }
    max.expected = Math.max(max.expected, e);
    max.other = Math.max(max.other, o);
  }
  const mean = (x: number) => (n ? x / n : 0);
  return {
    mean_expected: mean(sum.expected),
    max_expected: max.expected,
    mean_other: mean(sum.other),
    max_other: max.other,
    mean_blank: mean(sum.blank),
    entropy: mean(sum.entropy),
  };
}

const clip = (x: number) => Math.max(-30, Math.min(30, x));
const lines: string[] = [];
let used = 0;
let skipped = 0;

for (const entry of entries) {
  const wav = parseWav(readFileSync(resolve(folder, entry.wav)));
  const samples = resample(wav.samples, wav.sampleRate, LIMITS.sampleRate);
  const words = g2p(entry.text);
  const phoneCount = words.reduce((n, w) => n + (w.variants[0]?.length ?? 0), 0);
  if (checkAudio(samples, LIMITS.sampleRate, phoneCount)) {
    skipped++;
    continue;
  }
  const expectedTokens = words.flatMap((w) => w.variants[0]?.flatMap((u) => u.realisations[0]!) ?? []);
  const logits = await model.infer(normalise(samples), expectedTokens);
  const lp = logSoftmax(logits.data, logits.frames, model.vocab.size);
  if (isMismatch(lp, model.vocab, words)) {
    skipped++;
    continue;
  }
  let slots: ScoredSlot[];
  let today: (PhoneResult | null)[];
  const evaluated = words.filter((w) => w.variants.length > 0);
  const arpabetCount = evaluated.reduce((n, w) => n + w.variants[0]!.reduce((m, u) => m + u.arpabet.length, 0), 0);
  const shortContext = evaluated.length < config.shortContext.minWords || arpabetCount < config.shortContext.minPhones;
  try {
    const scoring = scoreUtterance(lp, model.vocab, words, config);
    if (config.crop.enabled && !shortContext) {
      const chosen = cropWords(scoring.slots, config, (i) => isFunctionWord(words[i]!.text));
      await scoreCrops(model, config, samples, scoring, chosen);
    }
    slots = scoring.slots;
    // What today's rules report, unit by unit, for the comparison.
    const phonesNow = decide(model.vocab, words, scoring, config, { shortContext }).words.flatMap((w) => w.phones);
    let at = 0;
    today = slots.map((slot) => (slot.slot.unit ? phonesNow[at++]! : null));
  } catch (error) {
    if (!(error instanceof AlignmentError)) throw error;
    skipped++;
    continue;
  }
  used++;
  const full = withWildcard(lp, model.vocab.blank);
  const spans = slots.map((s) => s.span);
  const units = slots.map((s, index) => ({ s, index })).filter((u) => u.s.slot.unit);
  const meanDuration = units.reduce((n, u) => n + u.s.endFrame - u.s.startFrame, 0) / Math.max(1, units.length);
  // matchLabels only reads `arpabet`; `index` leads back to the slot.
  const phones = units.map((u) => ({ arpabet: u.s.slot.unit!.arpabet, index: u.index }));
  const matched = matchLabels(phones as unknown as PhoneResult[], entry.phones);
  const sentence = createHash('sha1').update(entry.text.toLowerCase()).digest('hex').slice(0, 12);

  for (const sample of matched.samples) {
    const index = (sample.phone as unknown as { index: number }).index;
    const scored = slots[index]!;
    const unit = scored.slot.unit!;
    const word = scored.slot.wordIndex;
    const byType = new Map<string, ScoredCandidate[]>();
    for (const c of scored.candidates) {
      const id = c.candidate.rule.id;
      byType.set(id, [...(byType.get(id) ?? []), c]);
    }
    if (!byType.size) continue;
    const prev = previousSpan(spans, index);
    const next = nextSpan(spans, index);
    const from = prev ? prev.last + 1 : 0;
    const to = next ? next.first - 1 : full.frames - 1;
    const region = mass(full, from, to);
    const expected = [...new Set(scored.slot.options.flat())];
    const before = slots[index - 1]?.slot;
    const after = slots[index + 1]?.slot;
    const phone = baseOf(unit.arpabet[0]!);
    const stress = /\d$/.exec(unit.arpabet[0]!)?.[0];
    const functionWord = isFunctionWord(words[word]!.text);
    const duration = scored.endFrame - scored.startFrame;

    for (const [type, candidates] of byType) {
      const best = candidates.reduce((a, b) => (b.llr > a.llr ? b : a));
      const crops = candidates.flatMap((c) => (c.crop ? [c.crop] : []));
      const crop = crops.length ? crops.reduce((a, b) => (b.llr > a.llr ? b : a)) : null;
      const other = [...new Set(best.candidate.tokens)].filter((id) => !expected.includes(id));
      const stats = frameStats(full, from, to, expected, other, model.vocab.blank);
      const own = scored.span
        ? frameStats(full, scored.span.first, scored.span.last, expected, other, model.vocab.blank)
        : null;
      const x: Record<string, number> = {
        llr: clip(best.llr),
        second: Number(candidates.some((c) => c.secondSignal)),
        gop: scored.gop,
        has_crop: Number(!!crop),
        crop_llr: crop ? clip(crop.llr) : 0,
        crop_gop: crop ? crop.gop : 0,
        crop_second: Number(crops.some((c) => c.secondSignal)),
        llr_sum: crop ? clip(best.llr + crop.llr) : clip(best.llr),
        other_llr: clip(Math.max(-30, ...scored.candidates.filter((c) => c.candidate.rule.id !== type).map((c) => c.llr))),
        ...stats,
        peak_expected: own?.max_expected ?? 0,
        peak_other: own?.max_other ?? 0,
        emitted: Number(!!scored.span),
        mass_expected: Math.log(expected.reduce((n, id) => n + region[id]!, 0) + 1e-4),
        mass_other: Math.log(other.reduce((n, id) => n + region[id]!, 0) + 1e-4),
        duration: Math.log((duration + 1) / (meanDuration + 1)),
        rate: meanDuration,
        word_initial: Number(before?.wordIndex !== word),
        word_final: Number(unit.wordFinal),
        utterance_initial: Number(index === 0),
        utterance_final: Number(index === slots.length - 1),
        stress_primary: Number(stress === '1'),
        stress_secondary: Number(stress === '2'),
        function_word: Number(functionWord),
        near_wildcard: Number(scored.nearWildcard),
        merges_next: Number(scored.mergesWithNext),
        next_voiceless: Number(scored.nextOnset === 'voiceless'),
        next_voiced: Number(scored.nextOnset === 'voiced'),
        next_consonant_word: Number(scored.nextStartsWithConsonant),
        pause_before: prev && scored.span ? Math.min(25, scored.span.first - prev.last) : 0,
        pause_after: next && scored.span ? Math.min(25, next.first - scored.span.last) : 0,
      };
      for (const name of CLASSES) {
        x[`before_${name}`] = Number(classOf(before?.unit?.arpabet.at(-1)) === name);
        x[`after_${name}`] = Number(classOf(after?.unit?.arpabet[0]) === name);
      }
      lines.push(
        JSON.stringify({
          corpus: values.corpus,
          speaker: entry.speaker,
          sentence,
          phone,
          type,
          kind: best.candidate.rule.kind,
          y: Number(sample.mispronounced),
          rule: Number(today[index]?.status === 'error' && today[index]?.confusionId === type),
          truth: sample.truth,
          // The hard guards that stay whatever the model says.
          blocked: shortContext || (functionWord && VOWELS.has(phone) && best.candidate.rule.kind === 'substitution' && type !== 'r'),
          x,
        }),
      );
    }
  }
}
writeFileSync(values.out, lines.join('\n') + '\n');
console.log(`${values.corpus} ${split}: ${used} grabaciones (${skipped} descartadas), ${lines.length} filas`);
