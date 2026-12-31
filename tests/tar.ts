/** Builds small tar files by hand, including hostile ones that tar itself would refuse to make. */
export interface TarEntry {
  name: string;
  content?: string;
  /** '0' file, '2' symlink, '1' hard link, '5' directory. */
  type?: string;
  link?: string;
}

export function makeTar(entries: TarEntry[]): Buffer {
  const blocks = entries.map(({ name, content = '', type = '0', link = '' }) => {
    const header = Buffer.alloc(512);
    const octal = (n: number, width: number) => n.toString(8).padStart(width - 1, '0') + '\0';
    header.write(name, 0, 100);
    header.write(octal(0o644, 8), 100);
    header.write(octal(0, 8), 108);
    header.write(octal(0, 8), 116);
    header.write(octal(content.length, 12), 124);
    header.write(octal(0, 12), 136);
    header.write('        ', 148);
    header.write(type, 156);
    header.write(link, 157, 100);
    header.write('ustar\0', 257);
    header.write('00', 263);
    header.write(octal(header.reduce((a, b) => a + b, 0), 7), 148);
    const data = Buffer.alloc(Math.ceil(content.length / 512) * 512);
    data.write(content);
    return Buffer.concat([header, data]);
  });
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
