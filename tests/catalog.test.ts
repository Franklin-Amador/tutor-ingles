import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MODEL } from '../server/model-files.js';
import { catalogSchema, loadCatalog } from '../server/models/catalog.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const catalog = loadCatalog(root);
const raw = JSON.parse(readFileSync(new URL('../models/catalog.json', import.meta.url), 'utf8'));

describe('catalogue', () => {
  it('is valid and covers every role', () => {
    expect(new Set(catalog.map((e) => e.role))).toEqual(new Set(['pronunciation', 'llm', 'stt', 'tts', 'vad', 'runtime']));
  });

  it('pins the pronunciation model exactly as stage A did', () => {
    const entry = catalog.find((e) => e.role === 'pronunciation')!;
    expect(entry.files.map((f) => [f.name, f.bytes, f.sha256, f.url])).toEqual(
      MODEL.files.map((f) => [f.name, f.size, f.sha256, MODEL.baseUrl + f.name]),
    );
  });

  const broken = (change: (file: Record<string, unknown>) => void) => {
    const copy = structuredClone(raw);
    change(copy.entries[3].files[0]);
    return catalogSchema.safeParse(copy).success;
  };

  it.each([
    ['a moving Hugging Face branch', { url: 'https://huggingface.co/a/b/resolve/main/x.gguf' }],
    ['another host', { url: 'https://evil.example/x.gguf' }],
    ['plain http', { url: 'http://github.com/a/b/releases/download/v1/x.zip' }],
    ['a path in the file name', { name: '../x.gguf' }],
    ['a short hash', { sha256: 'abc' }],
    ['no size', { bytes: 0 }],
  ])('rejects %s', (_name, patch) => {
    expect(broken((file) => Object.assign(file, patch))).toBe(false);
  });

  it('rejects duplicate ids', () => {
    expect(catalogSchema.safeParse({ version: 1, entries: [raw.entries[0], raw.entries[0]] }).success).toBe(false);
  });
});
