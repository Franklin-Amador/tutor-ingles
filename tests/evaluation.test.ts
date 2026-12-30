import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertDisjointSpeakers, evaluate, fitThresholds, matchLabels, predict, type Sample } from '../scripts/lib/eval.js';
import { labelsFromTiers, textFromTiers } from '../scripts/lib/l2arctic.js';
import { parseManifest } from '../scripts/lib/manifest.js';
import { parseTextGrid } from '../scripts/lib/textgrid.js';
import { config, hear, scored } from './helpers.js';

const interval = (label: string, i: number) =>
  `        intervals [${i + 1}]:\n            xmin = ${i / 10}\n            xmax = ${(i + 1) / 10}\n            text = "${label}"\n`;
const tier = (name: string, labels: string[], n: number) =>
  `    item [${n}]:\n        class = "IntervalTier"\n        name = "${name}"\n        xmin = 0\n        xmax = 1\n        intervals: size = ${labels.length}\n` +
  labels.map(interval).join('');
const textGrid = (words: string[], phones: string[]) =>
  `File type = "ooTextFile"\nObject class = "TextGrid"\n\nxmin = 0\nxmax = 1\ntiers? <exists>\nsize = 2\nitem []:\n${tier('words', words, 1)}${tier('phones', phones, 2)}`;

const grid = textGrid(['', 'ship', 'school'], ['sil', 'SH', 'IH1,IY,s', 'P', 'sil,EH,a', 'S', 'K', 'UW1*', 'L,sil,d', 'ZH,err,s']);

describe('manifest paths', () => {
  const line = (wav: string) => JSON.stringify({ wav, text: 'hi', speaker: 'A', split: 'test', phones: [] });

  it.each(['../x.wav', 'a/../../x.wav', 'a\\..\\..\\x.wav', '/x.wav', 'C:\\x.wav', 'C:x.wav', '\\\\host\\share\\x.wav', '//host/share/x.wav'])(
    'rejects %s',
    (wav) => expect(() => parseManifest(line(wav))).toThrow('inside the data folder'),
  );

  it('accepts paths inside the folder', () => {
    expect(parseManifest(line('NJS/wav/arctic_a0001.wav'))).toHaveLength(1);
  });
});

describe('L2-ARCTIC import', () => {
  it('reads annotated phones', () => {
    const tiers = parseTextGrid(grid);
    expect(textFromTiers(tiers)).toBe('ship school');
    const labels = labelsFromTiers(tiers);
    expect(labels).toHaveLength(9);
    expect(labels[1]).toEqual({ expected: 'IH', label: 'substitution', actual: 'IY' });
    expect(labels[3]).toEqual({ expected: null, label: 'insertion', actual: 'EH' });
    expect(labels[6]).toEqual({ expected: 'UW', label: 'correct' });
    expect(labels[7]).toEqual({ expected: 'L', label: 'deletion' });
    expect(labels[8]).toEqual({ expected: 'ZH', label: 'substitution', actual: 'err' });
  });

  it('converts a speaker folder into a manifest', () => {
    const root = mkdtempSync(join(tmpdir(), 'tutor-l2-'));
    for (const speaker of ['AAA', 'BBB']) {
      mkdirSync(join(root, speaker, 'annotation'), { recursive: true });
      mkdirSync(join(root, speaker, 'wav'), { recursive: true });
      writeFileSync(join(root, speaker, 'annotation', 'a1.TextGrid'), grid);
      writeFileSync(join(root, speaker, 'wav', 'a1.wav'), '');
    }
    const project = fileURLToPath(new URL('..', import.meta.url));
    const out = join(root, 'manifest.jsonl');
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/import-l2arctic.ts', '--root', root, '--out', out, '--test', 'BBB'], { cwd: project });
    const entries = parseManifest(readFileSync(out, 'utf8'));
    expect(entries.map((e) => [e.speaker, e.split, e.wav])).toEqual([
      ['AAA', 'calibration', 'AAA/wav/a1.wav'],
      ['BBB', 'test', 'BBB/wav/a1.wav'],
    ]);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('evaluation', () => {
  const entry = (speaker: string, split: 'calibration' | 'test') => ({ wav: 'a.wav', text: 'a', speaker, split, phones: [] });

  it('refuses a speaker present in both splits', () => {
    expect(() => assertDisjointSpeakers([entry('x', 'calibration'), entry('x', 'test')])).toThrow('both splits');
    expect(() => assertDisjointSpeakers([entry('x', 'calibration'), entry('y', 'test')])).not.toThrow();
  });

  it('matches labels to units and computes metrics', async () => {
    const result = scored(await hear('ship', 'ʃ iː p'));
    const { samples, unmatched } = matchLabels(result.words.flatMap((w) => w.phones), [
      { expected: 'SH', label: 'correct' },
      { expected: 'IH', label: 'substitution', actual: 'IY' },
      { expected: 'P', label: 'correct' },
    ]);
    expect(unmatched).toBe(0);
    expect(samples.map((s) => s.truth)).toEqual([null, 'ih-iy', null]);
    const report = evaluate(samples, (s) => predict(s.phone, config));
    expect(report.overall).toMatchObject({ tp: 1, fp: 0, fn: 0, tn: 2, precision: 1, recall: 1, falseAlarmRate: 0 });
    expect(report.perConfusion['ih-iy']).toMatchObject({ tp: 1 });
  });

  it('fits the lowest threshold that keeps the target precision', () => {
    const sample = (llr: number, mispronounced: boolean): Sample => ({
      mispronounced,
      truth: mispronounced ? 'th' : null,
      phone: {
        expected: 'θ', arpabet: ['TH'], heard: null, status: 'ok', startMs: 0, endMs: 1,
        scores: { llr, gop: -3, candidates: [{ confusionId: 'th', llr, secondSignal: true, heard: 't' }] },
      },
    });
    const samples = [...[9, 8, 7, 6, 5, 4, 3, 2.5, 2.2, 2].map((x) => sample(x, true)), sample(1, false), sample(0.5, false)];
    const fit = fitThresholds(samples, config);
    expect(fit.fitted).toEqual(['th']);
    // 10 of 11 detections right (0.91) at llr >= 1; 10 of 12 (0.83) at llr >= 0.5.
    expect(fit.config.confusions['th']!.errorLlr).toBe(1);
    expect(fitThresholds(samples.slice(0, 2), config).unfitted).toEqual(['th']);
  });
});
