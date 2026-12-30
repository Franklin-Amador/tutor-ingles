import { win32 } from 'node:path';
import { z } from 'zod';

/** Manifests may come from elsewhere: no absolute, drive-qualified or UNC paths, and no "..". */
function staysInFolder(path: string): boolean {
  return win32.parse(path).root === '' && !path.split(/[\\/]/).includes('..');
}

export const phoneLabelSchema = z.object({
  /** ARPAbet without stress; null for an inserted sound. */
  expected: z.string().nullable(),
  label: z.enum(['correct', 'substitution', 'deletion', 'insertion']),
  /** What was actually said (substitution / insertion); "err" when the annotator could not say. */
  actual: z.string().optional(),
});

export const entrySchema = z.object({
  wav: z.string().min(1).refine(staysInFolder, 'wav must be a relative path inside the data folder'),
  text: z.string().min(1),
  speaker: z.string().min(1),
  split: z.enum(['calibration', 'test']),
  phones: z.array(phoneLabelSchema),
});

export type PhoneLabel = z.infer<typeof phoneLabelSchema>;
export type Entry = z.infer<typeof entrySchema>;

export function parseManifest(jsonl: string): Entry[] {
  return jsonl
    .split(/\r?\n/)
    .map((line, i) => ({ line: line.trim(), number: i + 1 }))
    .filter((x) => x.line !== '')
    .map(({ line, number }) => {
      try {
        return entrySchema.parse(JSON.parse(line));
      } catch (error) {
        throw new Error(`Manifest line ${number}: ${(error as Error).message}`);
      }
    });
}
