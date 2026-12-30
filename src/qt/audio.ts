// Decodes a movie's sound track to float samples (one array per channel).

import type { AudioTrack } from './mov.ts';
import { decodeIma4, decodeImaWav, decodePcm } from './adpcm.ts';

export interface Pcm {
  rate: number;
  channels: Float32Array[];
}

export function decodeAudioTrack(file: Uint8Array, t: AudioTrack): Pcm | null {
  let size = 0;
  for (const c of t.chunks) size += c.size;
  const data = new Uint8Array(size);
  let at = 0;
  for (const c of t.chunks) {
    data.set(file.subarray(c.offset, c.offset + c.size), at);
    at += c.size;
  }
  let channels: Float32Array[];
  switch (t.codec) {
    case 'ima4':
      channels = decodeIma4(data, t.channels);
      break;
    case 'ms\0\x11':
      if (!t.blockAlign) return null;
      channels = decodeImaWav(data, t.channels, t.blockAlign);
      break;
    case 'raw ':
    case 'NONE':
      channels = decodePcm(data, t.channels, t.bits, false, t.bits <= 8);
      break;
    case 'twos':
      channels = decodePcm(data, t.channels, t.bits, false, false);
      break;
    case 'sowt':
      channels = decodePcm(data, t.channels, t.bits, true, false);
      break;
    default:
      return null;
  }
  // Block codecs pad the last block; trim to the track's stated length.
  if (t.frames > 0 && channels[0].length > t.frames) channels = channels.map((c) => c.subarray(0, t.frames));
  return { rate: t.rate, channels };
}
