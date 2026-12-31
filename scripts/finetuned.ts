/**
 * npm run finetuned -- install --zip <modelo_pronunciacion.zip> [--sha256 <huella del zip>]
 * npm run finetuned -- fit     thresholds from the held-out calibration speakers -> frozen.json
 * npm run finetuned -- test    reserved speakers, once, with the frozen file -> result.json
 *
 * Everything goes to <models>/pronunciation-ft. The app keeps using today's model whatever the result.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { modelDirectory, projectRoot } from '../server/paths.js';
import { loadOnnxModel } from '../server/pronunciation/acoustic/onnx.js';
import { loadScoringConfig, scoringConfigSchema, type ScoringConfig } from '../server/pronunciation/config.js';
import { scoreCorpus } from './lib/corpus-report.js';
import { RESERVED_L2, confirms, fitRules, installBundle, judge, sha256, verifyBundle, type Card, type Tagged } from './lib/finetuned.js';
import { cachedModel, modelStamp } from './lib/logit-cache.js';
import { parseManifest, type Entry } from './lib/manifest.js';

const { values, positionals } = parseArgs({
  options: { zip: { type: 'string' }, sha256: { type: 'string' } },
  allowPositionals: true,
});
const current = modelDirectory();
const tuned = `${current}-ft`;
const data = process.env.ENGLISH_DATA_DIR ?? join(homedir(), 'english-data');
const CORPORA = { l2arctic: { folder: 'l2arctic/corpus', logits: '../logits' }, epadb: { folder: 'epadb', logits: 'logits' } };
const configPath = join(projectRoot(), 'config', 'scoring.json');
const frozenPath = join(tuned, 'frozen.json');

const card = (): Card => verifyBundle(tuned, join(current, 'vocab.json'), ['card.json', 'model_int8.onnx', 'vocab.json']);

async function score(directory: string, config: ScoringConfig, speakers: (corpus: string, e: Entry) => boolean) {
  const path = join(directory, 'model_int8.onnx');
  const stamp = await modelStamp(path);
  const loaded = await loadOnnxModel(path, join(directory, 'vocab.json'));
  const out: Tagged[] = [];
  for (const [corpus, where] of Object.entries(CORPORA)) {
    const folder = join(data, where.folder);
    const entries = parseManifest(readFileSync(join(folder, 'manifest.jsonl'), 'utf8')).filter((e) => speakers(corpus, e));
    if (!entries.length) throw new Error(`No hay grabaciones de ${corpus} para estos hablantes.`);
    const model = cachedModel(loaded, resolve(folder, where.logits), stamp);
    const { samples, failed } = await scoreCorpus(model, config, folder, entries, 'practice');
    if (failed) throw new Error(`${failed} grabaciones de ${corpus} fallaron.`);
    out.push(...samples.map((s) => ({ ...s, corpus })));
  }
  await loaded.release?.();
  return out;
}

const heldOut = (held: Card['held_out_speakers']) => (corpus: string, e: Entry) =>
  e.split === 'calibration' && held[corpus as keyof typeof held].includes(e.speaker);

function withRules(rules: ReturnType<typeof fitRules>, version: string, held: Card['held_out_speakers']) {
  const raw = JSON.parse(readFileSync(configPath, 'utf8'));
  raw.version = version;
  raw.calibration = {
    ...raw.calibration,
    corpus: 'EpaDB + L2-ARCTIC',
    date: new Date().toISOString().slice(0, 10),
    fitSpeakers: [...held.epadb, ...held.l2arctic],
    testSpeakers: ['EpaDB test', ...RESERVED_L2],
    comment: 'Fitted for the fine-tuned model only.',
    rules,
  };
  return raw;
}

async function fit(): Promise<void> {
  if (existsSync(frozenPath)) throw new Error(`Ya existe ${frozenPath}: los umbrales están congelados.`);
  const { held_out_speakers: held } = card();
  const base = loadScoringConfig(configPath);
  // Every confusion, with all its evidence.
  const evidence = await score(tuned, { ...base, calibration: undefined }, heldOut(held));
  let rules = fitRules(evidence, base);
  // Confirm with the real evaluator and its guards; drop what does not hold there.
  for (;;) {
    if (!Object.keys(rules).length) {
      console.log('Ningún sonido cumple el listón con este modelo. La app se queda con el modelo de hoy.');
      return;
    }
    const config = scoringConfigSchema.parse(withRules(rules, 'ft-check', held));
    const real = await score(tuned, config, heldOut(held));
    const failing = Object.keys(rules).filter((id) => !confirms(real, id));
    if (!failing.length) break;
    console.log(`No se sostienen en el evaluador completo: ${failing.join(', ')}`);
    rules = Object.fromEntries(Object.entries(rules).filter(([id]) => !failing.includes(id)));
  }
  const frozen = {
    model: sha256(join(tuned, 'model_int8.onnx')),
    config: withRules(rules, `ft-${new Date().toISOString().slice(0, 10)}`, held),
  };
  writeFileSync(frozenPath, JSON.stringify(frozen, null, 2), { flag: 'wx' });
  console.log(`Congelado en ${frozenPath}:`);
  console.table(rules);
}

async function test(): Promise<void> {
  const resultPath = join(tuned, 'result.json');
  if (existsSync(resultPath)) throw new Error(`Los hablantes reservados ya se puntuaron: ${resultPath}. No hay segundo intento.`);
  if (!existsSync(frozenPath)) throw new Error('Primero: npm run finetuned -- fit');
  card();
  const frozen = JSON.parse(readFileSync(frozenPath, 'utf8')) as { model: string; config: unknown };
  if (frozen.model !== sha256(join(tuned, 'model_int8.onnx'))) throw new Error('El modelo no es el que se congeló.');
  const config = scoringConfigSchema.parse(frozen.config);
  const reserved = (corpus: string, e: Entry) => e.split === 'test' && (corpus === 'epadb' || RESERVED_L2.includes(e.speaker));
  const today = await score(current, loadScoringConfig(configPath), reserved);
  const after = await score(tuned, config, reserved);
  const verdict = judge(today, after, Object.keys(config.calibration!.rules));
  writeFileSync(resultPath, JSON.stringify(verdict, null, 2), { flag: 'wx' });
  console.log(verdict.accepted ? 'ACEPTADO.' : `RECHAZADO:\n- ${verdict.reasons.join('\n- ')}`);
  for (const [corpus, t] of Object.entries(verdict.table)) console.log(corpus, 'hoy', t.today, 'ajustado', t.tuned);
}

async function install(): Promise<void> {
  if (!values.zip) throw new Error('Uso: install --zip <archivo> [--sha256 <huella>]');
  if (values.sha256 && sha256(resolve(values.zip)) !== values.sha256.toLowerCase()) throw new Error('La huella del zip no coincide.');
  await installBundle(values.zip, tuned, current);
  console.log(`Instalado en ${tuned}. El modelo actual no se ha tocado. Siguiente: npm run finetuned -- fit`);
}

const command = { install, fit, test }[positionals[0] as 'install' | 'fit' | 'test'];
if (!command) throw new Error('Uso: npm run finetuned -- install|fit|test');
await command();
