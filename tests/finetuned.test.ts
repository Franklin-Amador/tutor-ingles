import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { confirms, fitRules, installBundle, judge, type Tagged } from '../scripts/lib/finetuned.js';
import { loadScoringConfig } from '../server/pronunciation/config.js';
import { projectRoot } from '../server/paths.js';
import { makeTar } from './tar.js';

const hash = (data: string) => createHash('sha256').update(data).digest('hex');
const VOCAB = JSON.stringify({ '<pad>': 0, a: 1 });
const MODEL = 'fake model';

function bundle(change: { model?: string; vocab?: string; train?: string[] } = {}) {
  const vocab = change.vocab ?? VOCAB;
  const card = {
    format: 1,
    held_out_speakers: { epadb: ['spkr1'], l2arctic: ['MBMPS'] },
    train_speakers: change.train ?? ['spkr2'],
    files: { 'model_int8.onnx': hash(MODEL), 'vocab.json': hash(vocab) },
  };
  return { 'card.json': JSON.stringify(card), 'model_int8.onnx': change.model ?? MODEL, 'vocab.json': vocab };
}

describe('installing a fine-tuned model', () => {
  let root: string;
  let current: string;
  let target: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ft-'));
    current = join(root, 'pronunciation');
    target = join(root, 'pronunciation-ft');
    await mkdir(current);
    await writeFile(join(current, 'vocab.json'), VOCAB);
    await writeFile(join(current, 'model_int8.onnx'), 'today');
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  // tar.exe reads tar and zip alike, whatever the name.
  const install = async (entries: Record<string, string>) => {
    const archive = join(root, 'bundle.zip');
    await writeFile(archive, makeTar(Object.entries(entries).map(([name, content]) => ({ name, content }))));
    return installBundle(archive, target, current);
  };
  const untouched = async () => {
    expect(await readFile(join(current, 'model_int8.onnx'), 'utf8')).toBe('today');
    expect((await readdir(root)).filter((n) => n.includes('.tmp-'))).toEqual([]);
  };

  it('installs a good bundle beside the current model', async () => {
    await install(bundle());
    expect((await readdir(target)).sort()).toEqual(['card.json', 'model_int8.onnx', 'vocab.json']);
    await untouched();
    await expect(install(bundle())).rejects.toThrow(/no se sobrescribe/);
  });

  it.each([
    ['a wrong hash', bundle({ model: 'tampered' }), /Huella incorrecta/],
    ['another vocabulary', bundle({ vocab: JSON.stringify({ '<pad>': 0, b: 1 }) }), /vocabulario/],
    ['a reserved speaker in training', bundle({ train: ['ERMS'] }), /reservados/],
    ['a held-out speaker in training', bundle({ train: ['MBMPS'] }), /apartado/],
    ['an extra file', { ...bundle(), 'run.exe': 'x' }, /exactamente/],
    ['a path traversal entry', { ...bundle(), '../evil.txt': 'x' }, /peligrosa/],
  ])('refuses %s', async (_, entries, message) => {
    await expect(install(entries)).rejects.toThrow(message);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(join(root, 'evil.txt'))).toBe(false);
    await untouched();
  });
});

const sample = (mispronounced: boolean, llr: number, corpus = 'l2arctic', status = 'ok'): Tagged =>
  ({
    corpus,
    speaker: 'x',
    split: 'calibration',
    mispronounced,
    shortContext: false,
    phone: {
      status,
      confusionId: status === 'error' ? 'z-s' : undefined,
      arpabet: ['Z'],
      scores: { candidates: [{ confusionId: 'z-s', llr, secondSignal: true }] },
    },
  }) as unknown as Tagged;

const many = (n: number, make: () => Tagged) => Array.from({ length: n }, make);

describe('thresholds and acceptance', () => {
  const config = loadScoringConfig(join(projectRoot(), 'config', 'scoring.json'));

  it('fits a threshold that separates, and none where it cannot', () => {
    const separable = [...many(30, () => sample(true, 8)), ...many(200, () => sample(false, 1))];
    expect(fitRules(separable, config)['z-s']).toMatchObject({ calibrated: true });
    expect(fitRules(separable, config)['z-s']!.errorLlr).toBeGreaterThan(1);
    const mixed = [...many(30, () => sample(true, 3)), ...many(200, () => sample(false, 3))];
    expect(fitRules(mixed, config)).toEqual({});
  });

  it('does not count on corrections the evaluator blocks', () => {
    const blocked = (s: Tagged): Tagged => {
      Object.assign(s.phone.scores.candidates[0]!, { blocked: true });
      return s;
    };
    const correct = many(200, () => sample(false, 1));
    expect(fitRules([...many(30, () => blocked(sample(true, 8))), ...correct], config)).toEqual({});
    // False alarms that would be blocked must not raise the threshold either.
    const alarms = many(30, () => blocked(sample(false, 8)));
    expect(fitRules([...many(30, () => sample(true, 8)), ...alarms, ...correct], config)['z-s']).toBeDefined();
  });

  it('confirms only what the evaluator really reported', () => {
    const good = [...many(20, () => sample(true, 8, 'l2arctic', 'error')), ...many(100, () => sample(false, 1))];
    expect(confirms(good, 'z-s')).toBe(true);
    expect(confirms(many(100, () => sample(true, 8)), 'z-s')).toBe(false);
  });

  const reserved = (found: number, alarms: number) => [
    ...['l2arctic', 'epadb'].flatMap((c) => [
      ...many(found, () => sample(true, 8, c, 'error')),
      ...many(60 - found, () => sample(true, 1, c)),
      ...many(alarms, () => sample(false, 8, c, 'error')),
      ...many(300 - alarms, () => sample(false, 1, c)),
    ]),
  ];

  it('accepts only twice the detection at the same precision, in both corpora', () => {
    expect(judge(reserved(10, 0), reserved(25, 1), ['z-s']).accepted).toBe(true);
    expect(judge(reserved(10, 0), reserved(15, 0), ['z-s']).reasons.join()).toMatch(/no dobla/);
    expect(judge(reserved(10, 0), reserved(40, 8), ['z-s']).reasons.join()).toMatch(/menos del 90 %/);
    expect(judge(reserved(1, 0), reserved(50, 20), ['z-s']).reasons.join()).toMatch(/falsa alarma/);
    const onlyOne = reserved(25, 0).filter((s) => !(s.corpus === 'epadb' && s.phone.status === 'error'));
    expect(judge(reserved(10, 0), onlyOne, ['z-s']).accepted).toBe(false);
  });
});
