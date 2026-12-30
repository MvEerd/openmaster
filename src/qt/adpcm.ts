// IMA ADPCM in its two container flavours: QuickTime "ima4" packets and Microsoft WAV blocks
// (also found in movies as the 'ms\0\x11' codec). Both expand 4-bit codes to 16-bit samples.

const STEP = new Int16Array([
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552,
  1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
]);
const INDEX = new Int8Array([-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8]);

class State {
  pred = 0;
  index = 0;
  next(nibble: number): number {
    const step = STEP[this.index];
    let diff = step >> 3;
    if (nibble & 4) diff += step;
    if (nibble & 2) diff += step >> 1;
    if (nibble & 1) diff += step >> 2;
    this.pred += nibble & 8 ? -diff : diff;
    if (this.pred > 32767) this.pred = 32767;
    else if (this.pred < -32768) this.pred = -32768;
    this.index += INDEX[nibble];
    if (this.index < 0) this.index = 0;
    else if (this.index > 88) this.index = 88;
    return this.pred;
  }
}

/** QuickTime ima4: 34-byte packets per channel (2-byte state, then 64 samples), channels interleaved by packet. */
export function decodeIma4(d: Uint8Array, channels: number): Float32Array[] {
  const packets = Math.floor(d.length / (34 * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(packets * 64));
  const st = new State();
  for (let p = 0; p < packets; p++) {
    for (let c = 0; c < channels; c++) {
      let at = (p * channels + c) * 34;
      const head = (d[at] << 8) | d[at + 1];
      st.pred = ((head & 0xff80) << 16) >> 16;
      st.index = Math.min(88, head & 0x7f);
      at += 2;
      const o = out[c];
      let w = p * 64;
      for (let i = 0; i < 32; i++) {
        const b = d[at + i];
        o[w++] = st.next(b & 15) / 32768;
        o[w++] = st.next(b >> 4) / 32768;
      }
    }
  }
  return out;
}

/** WAV-style IMA ADPCM: blocks with a 4-byte state per channel, then 4-byte groups alternating between channels. */
export function decodeImaWav(d: Uint8Array, channels: number, blockAlign: number): Float32Array[] {
  const perBlock = Math.floor(((blockAlign - 4 * channels) * 8) / (4 * channels)) + 1;
  const blocks = Math.floor(d.length / blockAlign);
  const out = Array.from({ length: channels }, () => new Float32Array(blocks * perBlock));
  const st = Array.from({ length: channels }, () => new State());
  for (let b = 0; b < blocks; b++) {
    let at = b * blockAlign;
    const base = b * perBlock;
    for (let c = 0; c < channels; c++) {
      st[c].pred = ((d[at] | (d[at + 1] << 8)) << 16) >> 16;
      st[c].index = Math.min(88, d[at + 2]);
      out[c][base] = st[c].pred / 32768;
      at += 4;
    }
    for (let w = 1; w < perBlock; w += 8) {
      for (let c = 0; c < channels; c++) {
        const o = out[c];
        for (let i = 0; i < 4; i++) {
          const v = d[at++];
          if (w + i * 2 < perBlock) o[base + w + i * 2] = st[c].next(v & 15) / 32768;
          if (w + i * 2 + 1 < perBlock) o[base + w + i * 2 + 1] = st[c].next(v >> 4) / 32768;
        }
      }
    }
  }
  return out;
}

/** Linear PCM in the QuickTime flavours: 'raw ' (unsigned 8-bit or big-endian), 'twos' (big-endian), 'sowt' (little-endian). */
export function decodePcm(d: Uint8Array, channels: number, bits: number, littleEndian: boolean, unsigned8: boolean): Float32Array[] {
  const bytes = bits >> 3 || 1;
  const frames = Math.floor(d.length / (bytes * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  let at = 0;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++, at += bytes) {
      if (bytes === 1) out[c][i] = unsigned8 ? (d[at] - 128) / 128 : ((d[at] << 24) >> 24) / 128;
      else {
        const v = littleEndian ? d[at] | (d[at + 1] << 8) : (d[at] << 8) | d[at + 1];
        out[c][i] = ((v << 16) >> 16) / 32768;
      }
    }
  }
  return out;
}
