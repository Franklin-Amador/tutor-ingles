import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRIVATE_ENV, privateEnv } from '../server/native.js';
import { projectRoot } from '../server/paths.js';
import { buildMessages, trimHistory } from '../server/prompts/tutor.js';
import type { ChatMessage } from '../server/llm/types.js';

const root = projectRoot();
const sources = ['server', 'scripts', 'shared', 'tests'].flatMap((folder) =>
  readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(ts|mts|js|mjs)$/.test(name))
    .map((name) => join(root, folder, name)),
);

describe('telemetry stays off', () => {
  it('turns it off for this process and its children', () => {
    expect(PRIVATE_ENV.ORT_DISABLE_TELEMETRY).toBe('1');
    expect(privateEnv({ A: 'b' })).toEqual({ A: 'b', ORT_DISABLE_TELEMETRY: '1' });
  });

  it('lets only server/native.ts load the native libraries', () => {
    // Type-only imports are erased; anything else would load the library without the guard.
    const loads = /(?<!typeof )(?:from\s+|import\(\s*|require\(\s*|loadSherpaRaw\()['"](?:onnxruntime-node|sherpa-onnx-node)['"]|\)\(['"]sherpa-onnx-node['"]\)/;
    const offenders = sources
      .filter((file) => readFileSync(file, 'utf8').split('\n').some((line) => !line.startsWith('import type') && loads.test(line)))
      .map((file) => relative(root, file).replaceAll('\\', '/'));
    expect(offenders).toEqual(['server/native.ts']);
  });
});

describe('prompt cache', () => {
  it('keeps the start of the prompt while turns are added, and drops history in blocks', () => {
    let history: ChatMessage[] = [];
    let changes = 0;
    let previous = '';
    for (let i = 0; i < 40; i++) {
      history = trimHistory([...history, { role: i % 2 ? 'assistant' : 'user', content: `turn ${i}` }]);
      const first = buildMessages('B1', 'free', history)[1]!.content;
      if (previous && first !== previous) changes++;
      previous = first;
    }
    // 40 messages, at most 12 kept and cut back to 6: a few cuts, not one per turn.
    expect(changes).toBeLessThanOrEqual(5);
  });
});
