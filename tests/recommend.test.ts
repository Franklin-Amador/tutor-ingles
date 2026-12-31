import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseGpus } from '../server/hardware/detect.js';
import { memoryWarning, recommend } from '../server/hardware/recommend.js';
import { loadCatalog } from '../server/models/catalog.js';
import type { Hardware, Verdict } from '../shared/tutor.js';

const catalog = loadCatalog(fileURLToPath(new URL('..', import.meta.url)));
const entry = (id: string) => catalog.find((e) => e.id === id)!;
const GB = 1024 ** 3;
const machine = (ram: number, over: Partial<Hardware> = {}): Hardware => ({
  totalRam: ram * GB,
  freeRam: ram * 0.6 * GB,
  cpu: 'test',
  cores: 6,
  gpus: [{ name: 'iGPU', vram: 0.5 * GB }],
  freeDisk: 100 * GB,
  ...over,
});
const LLMS = ['qwen3.5-0.8b', 'qwen3.5-2b', 'qwen3.5-4b', 'gemma-4-e2b', 'tara-tutor-3b'];
const verdicts = (hardware: Hardware) => LLMS.map((id) => recommend(hardware, entry(id)).verdict);

describe('recommendation matrix', () => {
  const rec: Verdict = 'recomendado';
  const may: Verdict = 'posible';
  const no: Verdict = 'no_recomendado';

  it.each<[string, Hardware, Verdict[]]>([
    ['8 GB', machine(8), [rec, may, no, no, may]],
    ['8 GB as Windows reports it', machine(7.4), [rec, may, no, no, may]],
    ['16 GB with an RX 460 2 GB', machine(16, { gpus: [{ name: 'RX 460', vram: 2 * GB }] }), [rec, rec, may, may, may]],
    ['32 GB, 8 cores, 8 GB GPU', machine(32, { cores: 8, gpus: [{ name: 'GPU', vram: 8 * GB }] }), [rec, rec, rec, rec, rec]],
    ['32 GB without GPU', machine(32, { gpus: [] }), [rec, rec, may, may, may]],
    ['nearly full disk', machine(16, { freeDisk: 0.6 * GB }), [no, no, no, no, no]],
  ])('%s', (_name, hardware, expected) => {
    expect(verdicts(hardware)).toEqual(expected);
  });

  it('ignores disk space for what is already installed', () => {
    const full = machine(16, { freeDisk: 0 });
    expect(recommend(full, entry('qwen3.5-2b'), { installed: true }).verdict).toBe('recomendado');
  });

  it('warns about free memory without changing the verdict', () => {
    const busy = recommend(machine(8, { freeRam: 1.3 * GB }), entry('qwen3.5-0.8b'));
    expect(busy.verdict).toBe('recomendado');
    expect(busy.warning).toContain('cierra programas');
    expect(recommend(machine(8), entry('qwen3.5-0.8b')).warning).toBeNull();
  });

  it('prefers measured numbers to estimates', () => {
    const measurement = { date: '', tokensPerSecond: 3, firstTokenMs: 900, loadMs: 1000, peakMemoryMb: 900 };
    const slow = recommend(machine(16), entry('qwen3.5-0.8b'), { measurement });
    expect(slow).toMatchObject({ verdict: 'no_recomendado', measured: true });
    const fast = recommend(machine(16), entry('qwen3.5-4b'), { measurement: { ...measurement, tokensPerSecond: 20 } });
    expect(fast).toMatchObject({ verdict: 'recomendado', measured: true });
    expect(recommend(machine(16), entry('qwen3.5-4b')).measured).toBe(false);
  });

  it('parses one or several GPUs and survives junk', () => {
    expect(parseGpus('[{"name":"A","vram":8589934592}]')).toEqual([{ name: 'A', vram: 8 * GB }]);
    expect(parseGpus('{"name":"A","vram":0}')).toHaveLength(1);
    expect(parseGpus('not json')).toEqual([]);
  });
});

describe('memory warning before talking', () => {
  it('warns only when the free memory does not cover the whole set', () => {
    const GB = 1024 ** 3;
    expect(memoryWarning(0.8 * GB, 2 * GB)).toContain('cierra programas');
    expect(memoryWarning(6 * GB, 2 * GB)).toBeNull();
  });
});
