/**
 * Just enough Parquet to read the EpaDB copy without a dependency: BYTE_ARRAY columns (also inside
 * structs, without repeated fields), PLAIN or dictionary encoded, uncompressed or snappy, data
 * pages v1 and v2. Anything else is an error.
 */

/** Position in a buffer holding the Thrift compact encoding Parquet uses for its metadata. */
interface Cursor {
  data: Buffer;
  at: number;
}
type Struct = { [field: number]: Value };
type Value = boolean | number | Buffer | Struct | Value[];

const byte = (c: Cursor): number => {
  if (c.at >= c.data.length) throw new Error('Truncated Parquet data.');
  return c.data[c.at++]!;
};

function varint(c: Cursor): number {
  let result = 0;
  let scale = 1;
  for (;;) {
    const b = byte(c);
    result += (b & 127) * scale;
    if (b < 128) return result;
    scale *= 128;
  }
}

const zigzag = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);

function value(c: Cursor, type: number): Value {
  switch (type) {
    case 1:
    case 2:
      return type === 1;
    case 3:
      return byte(c);
    case 4:
    case 5:
    case 6:
      return zigzag(varint(c));
    case 7:
      c.at += 8;
      return c.data.readDoubleLE(c.at - 8);
    case 8: {
      const length = varint(c);
      c.at += length;
      return c.data.subarray(c.at - length, c.at);
    }
    case 9:
    case 10: {
      const header = byte(c);
      const items = header >> 4 === 15 ? varint(c) : header >> 4;
      const of = header & 15;
      // Booleans in a list are one byte each.
      return Array.from({ length: items }, () => (of === 1 || of === 2 ? byte(c) === 1 : value(c, of)));
    }
    case 12:
      return struct(c);
    default:
      throw new Error(`Unsupported Thrift type ${type}.`);
  }
}

function struct(c: Cursor): Struct {
  const out: Struct = {};
  let id = 0;
  for (;;) {
    const header = byte(c);
    if (header === 0) return out;
    id = header >> 4 ? id + (header >> 4) : zigzag(varint(c));
    out[id] = value(c, header & 15);
  }
}

export function unsnappy(data: Buffer): Buffer {
  const c = { data, at: 0 };
  const out = Buffer.alloc(varint(c));
  let size = 0;
  while (c.at < data.length) {
    const tag = byte(c);
    const kind = tag & 3;
    if (kind === 0) {
      let length = tag >> 2;
      if (length >= 60) {
        const bytes = length - 59;
        length = data.readUIntLE(c.at, bytes);
        c.at += bytes;
      }
      length++;
      size += data.copy(out, size, c.at, c.at + length);
      c.at += length;
      continue;
    }
    let length: number;
    let distance: number;
    if (kind === 1) {
      length = ((tag >> 2) & 7) + 4;
      distance = ((tag >> 5) << 8) | byte(c);
    } else {
      length = (tag >> 2) + 1;
      const bytes = kind === 2 ? 2 : 4;
      distance = data.readUIntLE(c.at, bytes);
      c.at += bytes;
    }
    if (distance <= 0 || distance > size) throw new Error('Corrupt snappy data.');
    // Byte by byte: a copy may overlap what it is writing.
    for (let i = 0; i < length; i++, size++) out[size] = out[size - distance]!;
  }
  if (size !== out.length) throw new Error('Corrupt snappy data.');
  return out;
}

/** The RLE / bit-packed hybrid used for definition levels and dictionary indices. */
function hybrid(data: Buffer, width: number, count: number): number[] {
  const c = { data, at: 0 };
  const out: number[] = [];
  while (out.length < count) {
    const header = varint(c);
    if (header % 2) {
      const groups = Math.floor(header / 2);
      for (let i = 0; i < groups * 8; i++) {
        let n = 0;
        for (let bit = 0; bit < width; bit++) {
          const position = i * width + bit;
          n |= ((data[c.at + (position >> 3)]! >> (position & 7)) & 1) << bit;
        }
        out.push(n);
      }
      c.at += groups * width;
    } else {
      const bytes = Math.ceil(width / 8);
      const n = bytes ? data.readUIntLE(c.at, bytes) : 0;
      c.at += bytes;
      for (let i = 0; i < header / 2; i++) out.push(n);
    }
    if (c.at > data.length) throw new Error('Truncated Parquet data.');
  }
  return out.slice(0, count);
}

function byteArrays(data: Buffer, count: number): Buffer[] {
  let at = 0;
  return Array.from({ length: count }, () => {
    const length = data.readUInt32LE(at);
    at += 4 + length;
    return data.subarray(at - length, at);
  });
}

const BYTE_ARRAY = 6;
const OPTIONAL = 1;
const REPEATED = 2;

/** Reads the named columns ("audio.bytes" for a field of a struct), one value or null per row. */
export function readColumns(file: Buffer, names: readonly string[]): Record<string, (Buffer | null)[]> {
  if (file.subarray(-4).toString('latin1') !== 'PAR1') throw new Error('Not a Parquet file.');
  const footer = file.length - 8 - file.readUInt32LE(file.length - 8);
  const meta = struct({ data: file, at: footer });
  const schema = meta[2] as Struct[];
  // How many optional fields lie on the path of each column: its maximum definition level.
  const depth = new Map<string, number>();
  const walk = (index: number, path: string[], level: number): number => {
    const element = schema[index]!;
    const here = index ? [...path, (element[4] as Buffer).toString()] : [];
    if (index && element[3] === OPTIONAL) level++;
    if (index && element[3] === REPEATED) throw new Error('Repeated Parquet fields are not supported.');
    let next = index + 1;
    if (element[5]) for (let i = 0; i < (element[5] as number); i++) next = walk(next, here, level);
    else depth.set(here.join('.'), level);
    return next;
  };
  walk(0, [], 0);

  const out: Record<string, (Buffer | null)[]> = {};
  for (const name of names) {
    if (!depth.has(name)) throw new Error(`Column "${name}" not found.`);
    out[name] = [];
  }
  for (const group of meta[4] as Struct[]) {
    for (const chunk of group[1] as Struct[]) {
      const column = chunk[3] as Struct;
      const name = (column[3] as Buffer[]).map((p) => p.toString()).join('.');
      const values = out[name];
      if (!values) continue;
      const codec = column[4] as number;
      if (column[1] !== BYTE_ARRAY || codec > 1) throw new Error(`Unsupported type or codec in "${name}".`);
      const unpack = codec === 1 ? unsnappy : (data: Buffer) => data;
      const max = depth.get(name)!;
      const width = max ? Math.floor(Math.log2(max)) + 1 : 0;
      const dataPage = column[9] as number;
      const c = { data: file, at: Math.min(dataPage, (column[11] as number) || dataPage) };
      let dictionary: Buffer[] = [];
      for (let read = 0; read < (column[5] as number); ) {
        const header = struct(c);
        const body = file.subarray(c.at, c.at + (header[3] as number));
        c.at += body.length;
        if (header[1] === 2) {
          dictionary = byteArrays(unpack(body), (header[7] as Struct)[1] as number);
          continue;
        }
        let data: Buffer;
        let count: number;
        let encoding: number;
        let levels: number[] | null = null;
        if (header[1] === 0) {
          const page = header[5] as Struct;
          [count, encoding] = [page[1] as number, page[2] as number];
          data = unpack(body);
          if (width) {
            const length = data.readUInt32LE(0);
            levels = hybrid(data.subarray(4, 4 + length), width, count);
            data = data.subarray(4 + length);
          }
        } else if (header[1] === 3) {
          const page = header[8] as Struct;
          [count, encoding] = [page[1] as number, page[4] as number];
          const skip = (page[5] as number) + (page[6] as number);
          if (width) levels = hybrid(body.subarray(page[6] as number, skip), width, count);
          data = body.subarray(skip);
          if (page[7] !== false) data = unpack(data);
        } else throw new Error(`Unsupported page type ${String(header[1])}.`);
        const present = levels ? levels.filter((l) => l === max).length : count;
        let items: Buffer[];
        if (encoding === 0) items = byteArrays(data, present);
        else if (encoding === 2 || encoding === 8) {
          const indices = data[0] ? hybrid(data.subarray(1), data[0], present) : new Array<number>(present).fill(0);
          items = indices.map((i) => dictionary[i]!);
        } else throw new Error(`Unsupported encoding ${encoding} in "${name}".`);
        let next = 0;
        if (levels) for (const level of levels) values.push(level === max ? items[next++]! : null);
        else for (const item of items) values.push(item);
        read += count;
      }
    }
  }
  return out;
}
