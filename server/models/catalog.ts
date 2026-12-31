/** The model catalogue: the only source of download URLs. Nothing else is ever fetched. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const ROLES = ['pronunciation', 'llm', 'stt', 'tts', 'vad', 'runtime'] as const;

/** A plain file name: no directories, no drive letters, no leading dot. */
const fileName = z.string().regex(/^[\w][\w.+-]*$/);
const PINNED =
  /^https:\/\/(huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/|github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\/[\w.-]+\/)[\w.+-]+$/;

const fileSchema = z.strictObject({
  name: fileName,
  url: z.string().regex(PINNED, 'URL must be a pinned Hugging Face revision or GitHub release asset'),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export const entrySchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/),
  role: z.enum(ROLES),
  name: z.string().min(1),
  licence: z.string().min(1),
  /** Estimated resident memory when loaded. */
  memoryMb: z.number().int().positive(),
  minRamGb: z.number().positive(),
  notes: z.string().min(1),
  files: z.array(fileSchema).min(1),
  /** Archives only: approximate extracted size and files that must be present afterwards. */
  unpackedMb: z.number().positive().optional(),
  requires: z.array(fileName).optional(),
});

export const catalogSchema = z
  .strictObject({ version: z.literal(1), entries: z.array(entrySchema).min(1) })
  .refine((c) => new Set(c.entries.map((e) => e.id)).size === c.entries.length, 'Duplicate id');

export type CatalogEntry = z.infer<typeof entrySchema>;
export type Role = CatalogEntry['role'];

export const isArchive = (name: string) => /\.(zip|tar\.bz2)$/.test(name);
export const downloadBytes = (entry: CatalogEntry) => entry.files.reduce((n, f) => n + f.bytes, 0);
/** Disk needed to install: the download plus, for archives, the extracted copy. */
export const diskBytes = (entry: CatalogEntry) => downloadBytes(entry) + (entry.unpackedMb ?? 0) * 1e6;

export function loadCatalog(root: string): CatalogEntry[] {
  return catalogSchema.parse(JSON.parse(readFileSync(join(root, 'models', 'catalog.json'), 'utf8'))).entries;
}
