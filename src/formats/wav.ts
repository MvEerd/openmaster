// RIFF/WAVE sounds. Most of the game's effects are IMA ADPCM, which browsers no longer decode.

import { decodeImaWav, decodePcm } from '../qt/adpcm.ts';

export interface WavPcm {
  rate: number;
  channels: Float32Array[];
}

export function isWav(b: Uint8Array): boolean {
  return b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41;
}

/** Decode PCM and IMA ADPCM WAV files; null for anything else. */
export function decodeWav(b: Uint8Array): WavPcm | null {
  if (!isWav(b)) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let fmt = -1, data = -1, dataSize = 0;
  for (let o = 12; o + 8 <= b.length; ) {
    const id = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    const size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') fmt = o + 8;
    else if (id === 'data') {
      data = o + 8;
      dataSize = Math.min(size, b.length - data);
      break;
    }
    o += 8 + size + (size & 1);
  }
  if (fmt < 0 || data < 0) return null;
  const tag = dv.getUint16(fmt, true);
  const channels = dv.getUint16(fmt + 2, true) || 1;
  const rate = dv.getUint32(fmt + 4, true);
  const blockAlign = dv.getUint16(fmt + 12, true);
  const bits = dv.getUint16(fmt + 14, true);
  const body = b.subarray(data, data + dataSize);
  if (tag === 1) return { rate, channels: decodePcm(body, channels, bits, true, bits <= 8) };
  if (tag === 0x11 && blockAlign > 4 * channels) return { rate, channels: decodeImaWav(body, channels, blockAlign) };
  return null;
}
