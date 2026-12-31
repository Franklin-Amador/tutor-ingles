/** Builds tiny Parquet files: optional string columns, "a.b" being field b of struct a. */
type Field = [id: number, type: keyof typeof TYPES, value: unknown];

function varint(n: number): number[] {
  const out: number[] = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  out.push(n);
  return out;
}

const TYPES = { int: 5, bytes: 8, list: 9, struct: 12 };

function item(type: keyof typeof TYPES, value: unknown): number[] {
  if (type === 'int') return varint((value as number) * 2);
  if (type === 'bytes') return [...varint(Buffer.byteLength(value as string)), ...Buffer.from(value as string)];
  if (type === 'struct') return struct(value as Field[]);
  const [of, items] = value as [keyof typeof TYPES, unknown[]];
  const header = items.length < 15 ? [(items.length << 4) | TYPES[of]] : [0xf0 | TYPES[of], ...varint(items.length)];
  return [...header, ...items.flatMap((v) => item(of, v))];
}

function struct(fields: Field[]): number[] {
  let last = 0;
  const out = fields.flatMap(([id, type, value]) => {
    const header = ((id - last) << 4) | TYPES[type];
    last = id;
    return [header, ...item(type, value)];
  });
  return [...out, 0];
}

const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const plain = (values: string[]) => values.flatMap((v) => [...u32(Buffer.byteLength(v)), ...Buffer.from(v)]);
/** Snappy made of a single literal. */
const literal = (data: number[]) => [...varint(data.length), 61 << 2, (data.length - 1) & 255, (data.length - 1) >> 8, ...data];

export function parquet(columns: Record<string, (string | null)[]>, kind: 'plain' | 'dictionary' | 'snappy'): Buffer {
  const file = [...Buffer.from('PAR1')];
  const pack = kind === 'snappy' ? literal : (data: number[]) => data;
  const chunks: Field[][] = [];
  const schema: Field[][] = [];
  for (const [name, rows] of Object.entries(columns)) {
    const path = name.split('.');
    path.forEach((part, i) => {
      schema.push(
        i === path.length - 1
          ? [[1, 'int', 6], [3, 'int', 1], [4, 'bytes', part]]
          : [[3, 'int', 1], [4, 'bytes', part], [5, 'int', 1]],
      );
    });
    const present = rows.filter((v): v is string => v !== null);
    // Definition levels as runs of one.
    const levels = rows.flatMap((v) => [2, v === null ? 0 : path.length]);
    const page = (type: number, body: number[], header: Field) => {
      const data = pack(body);
      const at = file.length;
      file.push(...struct([[1, 'int', type], [2, 'int', body.length], [3, 'int', data.length], header]), ...data);
      return at;
    };
    const dictionary = [...new Set(present)];
    const dictionaryAt =
      kind === 'dictionary' ? page(2, plain(dictionary), [7, 'struct', [[1, 'int', dictionary.length]]]) : null;
    // Indices as runs of one, one byte wide.
    const values = kind === 'dictionary' ? [8, ...present.flatMap((v) => [2, dictionary.indexOf(v)])] : plain(present);
    const dataAt = page(0, [...u32(levels.length), ...levels, ...values], [
      5,
      'struct',
      [[1, 'int', rows.length], [2, 'int', kind === 'dictionary' ? 8 : 0]],
    ]);
    const meta: Field[] = [
      [1, 'int', 6],
      [3, 'list', ['bytes', path]],
      [4, 'int', kind === 'snappy' ? 1 : 0],
      [5, 'int', rows.length],
      [9, 'int', dataAt],
    ];
    if (dictionaryAt !== null) meta.push([11, 'int', dictionaryAt]);
    chunks.push([[3, 'struct', meta]]);
  }
  const roots = new Set(Object.keys(columns).map((n) => n.split('.')[0])).size;
  const footer = struct([
    [2, 'list', ['struct', [[[4, 'bytes', 'schema'], [5, 'int', roots]], ...schema]]],
    [4, 'list', ['struct', [[[1, 'list', ['struct', chunks]]]]]],
  ]);
  file.push(...footer, ...u32(footer.length), ...Buffer.from('PAR1'));
  return Buffer.from(file);
}
