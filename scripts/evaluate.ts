/**
 * Usage: npm run evaluate -- --data <folder> [--manifest manifest.jsonl] [--fit --out fitted.json] [--dump s.csv]
 * Thresholds are fitted on "calibration" speakers and reported on held-out "test" speakers only.
 *
 * npm run evaluate:l2arctic (or evaluate:epadb) [-- --mode practice|conversation] [--split calibration|test]
 * [--speaker ID] [--extra N] [--data <folder>] reports the evaluator exactly as the app runs it on that
 * corpus of Spanish speakers, per speaker, split and type. Model outputs are cached next to the corpus,
 * outside the project.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createModelProvider } from '../server/model-provider.js';
import { modelDirectory, projectRoot } from '../server/paths.js';
import { assess } from '../server/pronunciation/assess.js';
import { loadScoringConfig } from '../server/pronunciation/config.js';
import { resample } from '../shared/resample.js';
import { LIMITS } from '../shared/types.js';
import { parseWav } from '../shared/wav.js';
import {
  TARGET_PRECISION, assertDisjointSpeakers, evaluate, fitThresholds, matchLabels, predict, type Sample,
} from './lib/eval.js';
import { parseManifest, type Entry } from './lib/manifest.js';
import { printReport, scoreCorpus, type Mode } from './lib/corpus-report.js';
import { cachedModel, modelStamp } from './lib/logit-cache.js';

const { values } = parseArgs({
  options: {
    data: { type: 'string' },
    manifest: { type: 'string', default: 'manifest.jsonl' },
    fit: { type: 'boolean', default: false },
    out: { type: 'string' },
    /** CSV with both scores (sentence and word-only) of every candidate of the test speakers. */
    dump: { type: 'string' },
    /** Report the evaluator as shipped instead of fitting or predicting thresholds. */
    report: { type: 'boolean', default: false },
    mode: { type: 'string' },
    corpus: { type: 'string', default: 'l2arctic' },
    split: { type: 'string' },
    speaker: { type: 'string' },
    /** Overrides conversation.extraLlr, to measure what it is worth. */
    extra: { type: 'string' },
  },
});

/** Where each corpus keeps its manifest, and its cache of model outputs relative to that. */
const CORPORA: Record<string, { folder: string; logits: string }> = {
  l2arctic: { folder: 'l2arctic/corpus', logits: '../logits' },
  epadb: { folder: 'epadb', logits: 'logits' },
};

async function reportCorpus(): Promise<void> {
  const corpus = CORPORA[values.corpus!];
  if (!corpus) throw new Error(`--corpus: ${Object.keys(CORPORA).join(' o ')}.`);
  const folder = resolve(values.data ?? join(homedir(), 'english-data', corpus.folder));
  let entries = parseManifest(readFileSync(resolve(folder, values.manifest!), 'utf8'));
  assertDisjointSpeakers(entries);
  if (values.split) entries = entries.filter((e) => e.split === values.split);
  if (values.speaker) entries = entries.filter((e) => e.speaker === values.speaker);
  const config = loadScoringConfig(join(projectRoot(), 'config', 'scoring.json'));
  if (values.extra !== undefined) config.conversation.extraLlr = Number(values.extra);
  const loaded = await createModelProvider(modelDirectory(), false).get();
  if (!loaded) throw new Error('El modelo no está instalado (npm run models:download).');
  const stamp = await modelStamp(join(modelDirectory(), 'model_int8.onnx'));
  const model = cachedModel(loaded, resolve(folder, corpus.logits), stamp);
  const modes: Mode[] = values.mode ? [values.mode as Mode] : ['practice', 'conversation'];
  for (const mode of modes) {
    const extra = mode === 'conversation' ? ` (extraLlr ${config.conversation.extraLlr}, texto de referencia)` : '';
    console.log(`\n=== Modo ${mode === 'practice' ? 'práctica' : 'conversación'}${extra} ===`);
    const { samples, rejected, failed } = await scoreCorpus(model, config, folder, entries, mode);
    console.log(`${entries.length} grabaciones, ${rejected} rechazadas, ${failed} con fallo, ${samples.length} unidades`);
    printReport(samples);
  }
}

async function main(): Promise<void> {
  if (values.report) return reportCorpus();
  if (!values.data) throw new Error('Uso: --data <carpeta> [--manifest m.jsonl] [--fit --out fitted.json] [--dump s.csv]');
  const folder = resolve(values.data);
  const entries = parseManifest(readFileSync(resolve(folder, values.manifest!), 'utf8'));
  assertDisjointSpeakers(entries);

  let config = loadScoringConfig(join(projectRoot(), 'config', 'scoring.json'));
  // Offline there is no latency to protect: score every candidate word on its own too.
  config.crop.maxWords = 1000;
  // Fitting and predicting look at every confusion, not only the already calibrated ones.
  config = { ...config, calibration: undefined };
  const model = await createModelProvider(modelDirectory(), false).get();
  if (!model) throw new Error('El modelo no está instalado (npm run models:download).');

  const run = async (split: Entry['split']): Promise<Sample[]> => {
    const samples: Sample[] = [];
    let unmatched = 0;
    let failed = 0;
    const selected = entries.filter((e) => e.split === split);
    for (const entry of selected) {
      try {
        const wav = parseWav(readFileSync(resolve(folder, entry.wav)));
        const audio = resample(wav.samples, wav.sampleRate, LIMITS.sampleRate);
        const result = await assess(model, config, audio, entry.text);
        if (result.kind === 'rejected') {
          failed++;
          continue;
        }
        const matched = matchLabels(result.words.flatMap((w) => w.phones), entry.phones);
        samples.push(...matched.samples.map((s) => ({ ...s, shortContext: result.shortContext })));
        unmatched += matched.unmatched;
      } catch (error) {
        console.warn(`${entry.wav}: ${(error as Error).message}`);
        failed++;
      }
    }
    console.log(`${split}: ${selected.length} grabaciones, ${failed} rechazadas, ${samples.length} unidades, ${unmatched} sin emparejar`);
    return samples;
  };

  if (values.fit) {
    const calibration = await run('calibration');
    if (calibration.length === 0) throw new Error('No hay datos de calibración.');
    const fit = fitThresholds(calibration.filter((s) => !s.shortContext), config, TARGET_PRECISION);
    config = {
      ...fit.config,
      version: `${config.version}+fit-${new Date().toISOString().slice(0, 10)}`,
      calibrated: fit.fitted.length > 0,
    };
    console.log(`Umbrales ajustados (${fit.fitted.length}): ${fit.fitted.join(', ') || '-'}`);
    console.log(`Sin datos suficientes, se mantienen (${fit.unfitted.length}): ${fit.unfitted.join(', ') || '-'}`);
    if (values.out) writeFileSync(resolve(values.out), JSON.stringify(config, null, 2) + '\n');
  }

  const test = await run('test');
  if (values.dump) {
    const rows = test.flatMap((s) =>
      s.phone.scores.candidates.map((c) =>
        [
          s.phone.arpabet.join(' '), c.confusionId, c.llr, s.phone.scores.gop, c.secondSignal,
          c.crop?.llr ?? '', c.crop?.gop ?? '', c.crop?.secondSignal ?? '', s.mispronounced, s.truth ?? '',
        ].join(','),
      ),
    );
    const header = 'arpabet,confusion,llr,gop,second,crop_llr,crop_gop,crop_second,mispronounced,truth';
    writeFileSync(resolve(values.dump), [header, ...rows].join('\n') + '\n');
  }
  const report = evaluate(test, (s) => (s.shortContext ? null : predict(s.phone, config)));
  const percent = (x: number | null) => (x === null ? 'n/d' : `${(x * 100).toFixed(1)}%`);
  const rows = Object.fromEntries(
    Object.entries({ TOTAL: report.overall, ...report.perConfusion }).map(([id, m]) => [
      id,
      { precision: percent(m.precision), recall: percent(m.recall), falseAlarm: percent(m.falseAlarmRate), tp: m.tp, fp: m.fp, fn: m.fn, tn: m.tn },
    ]),
  );
  console.log('\nResultados en hablantes de prueba (test):');
  console.table(rows);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
