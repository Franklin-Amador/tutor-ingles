import { z } from 'zod';

export interface Vocab {
  size: number;
  blank: number;
  id(token: string): number | undefined;
  token(id: number): string;
}

const schema = z.record(z.string(), z.number().int().nonnegative());

/** Builds the token table from vocab.json ({token: id}). Ids are never hard-coded. */
export function parseVocab(json: unknown): Vocab {
  const map = new Map(Object.entries(schema.parse(json)));
  const byId = new Map([...map].map(([t, i]) => [i, t]));
  const blank = map.get('<pad>');
  if (blank === undefined) throw new Error('vocab.json has no <pad> (CTC blank) token');
  const size = Math.max(...map.values()) + 1;
  return { size, blank, id: (t) => map.get(t), token: (i) => byId.get(i) ?? '?' };
}
