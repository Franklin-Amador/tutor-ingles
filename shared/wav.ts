/** 16-bit PCM WAV encoding and defensive parsing. No dependencies (used by web, server, scripts). */
export class WavError extends Error {}

export interface WavData {
  sampleRate: number;
  samples: Float32Array;
}

export function parseWav(bytes: Uint8Array): WavData {
  if (bytes.length < 44) throw new WavError('El archivo es demasiado pequeño para ser WAV.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new WavError('No es un archivo WAV (RIFF/WAVE).');

  let offset = 12;
  let format: { code: number; channels: number; rate: number; bits: number } | null = null;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (size > bytes.length - body) throw new WavError('WAV truncado o con tamaños inválidos.');
    if (id === 'fmt ') {
      if (size < 16) throw new WavError('Cabecera de formato WAV inválida.');
      let code = view.getUint16(body, true);
      // WAVE_FORMAT_EXTENSIBLE keeps the real code at the start of the sub-format GUID.
      if (code === 0xfffe && size >= 40) code = view.getUint16(body + 24, true);
      format = {
        code,
        channels: view.getUint16(body + 2, true),
        rate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      if (!format) throw new WavError('WAV sin cabecera de formato antes de los datos.');
      if (format.code !== 1 || format.bits !== 16) throw new WavError('Solo se admite WAV PCM de 16 bits.');
      if (format.channels !== 1) throw new WavError('Solo se admite audio mono.');
      if (format.rate < 8000 || format.rate > 192000) throw new WavError('Frecuencia de muestreo no válida.');
      if (size % 2 !== 0) throw new WavError('Bloque de datos WAV inválido.');
      const samples = new Float32Array(size / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(body + i * 2, true) / 32768;
      return { sampleRate: format.rate, samples };
    }
    offset = body + size + (size % 2);
  }
  throw new WavError('WAV sin bloque de datos.');
}

export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(out.buffer);
  const tag = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(s < 0 ? s * 32768 : s * 32767), true);
  }
  return out;
}
