/**
 * Usage: npm run evaluate -- --data <folder> [--manifest manifest.jsonl] [--fit --out fitted.json]
 * Thresholds are fitted on "calibration" speakers and reported on held-out "test" speakers only.
 */
import { readFileSync, writeFileSync } from 'node:fs';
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

const { values } = parseArgs({
  options: {
    data: { type: 'string' },
    manifest: { type: 'string', default: 'manifest.jsonl' },
    fit: { type: 'boolean', default: false },
    out: { type: 'string' },
  },
});

async function main(): Promise<void> {
  if (!values.data) throw new Error('Uso: --data <carpeta> [--manifest m.jsonl] [--fit --out fitted.json]');
  const folder = resolve(values.data);
  const entries = parseManifest(readFileSync(resolve(folder, values.manifest!), 'utf8'));
  assertDisjointSpeakers(entries);

  let config = loadScoringConfig(join(projectRoot(), 'config', 'scoring.json'));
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
