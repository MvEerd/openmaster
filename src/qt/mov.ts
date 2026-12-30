// QuickTime movie demuxer: just enough of the classic (1998) container to list each track's samples.
// Handles zlib-compressed movie headers (cmov), which QuickTime 3 wrote for many of the game's clips.

import { unzlibSync } from 'fflate';

export interface Sample {
  offset: number;
  size: number;
  /** Start time and duration in seconds. */
  time: number;
  duration: number;
  key: boolean;
  /** Index of the sample description (and so the palette) this sample uses. */
  desc: number;
}

/** One edit-list entry: `duration` seconds of the track's media from `media` shown at movie time `at` (media -1: a gap). */
export interface Edit {
  at: number;
  media: number;
  duration: number;
}

export interface VideoTrack {
  kind: 'video';
  codec: string;
  width: number;
  height: number;
  depth: number;
  /** The sample description marks the picture as greyscale. */
  gray: boolean;
  /** 256 RGB triples for palettised codecs, when the file carries a colour table. */
  palette?: Uint8Array;
  /** One palette per sample description, when the track has several. */
  palettes?: (Uint8Array | undefined)[];
  samples: Sample[];
  /** Seconds into the movie at which this track starts (from its edit list). */
  start: number;
  edits: Edit[];
  /** Length of the media itself, in seconds. */
  duration: number;
}

export interface AudioTrack {
  kind: 'audio';
  codec: string;
  channels: number;
  bits: number;
  rate: number;
  /** Bytes per compressed block (all channels), for block-based codecs. */
  blockAlign: number;
  /** Byte ranges holding the sound data, in play order, with the frame count of each. */
  chunks: { offset: number; size: number; frames: number }[];
  frames: number;
  start: number;
  duration: number;
}

export interface Movie {
  duration: number;
  /** The main (largest) video track. */
  video?: VideoTrack;
  /** Every video track with samples, in file order. */
  videos: VideoTrack[];
  audio?: AudioTrack;
  tracks: (VideoTrack | AudioTrack)[];
}

interface Atom {
  type: string;
  start: number;
  end: number;
}

const latin1 = new TextDecoder('latin1');

function* atoms(b: Uint8Array, start: number, end: number): Generator<Atom> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = start;
  while (o + 8 <= end) {
    let size = dv.getUint32(o);
    const type = latin1.decode(b.subarray(o + 4, o + 8));
    let head = 8;
    if (size === 1 && o + 16 <= end) {
      size = dv.getUint32(o + 8) * 2 ** 32 + dv.getUint32(o + 12);
      head = 16;
    } else if (size === 0) size = end - o;
    if (size < head || o + size > end) return;
    yield { type, start: o + head, end: o + size };
    o += size;
  }
}

function child(b: Uint8Array, parent: Atom, type: string): Atom | undefined {
  for (const a of atoms(b, parent.start, parent.end)) if (a.type === type) return a;
  return undefined;
}

function path(b: Uint8Array, parent: Atom, ...types: string[]): Atom | undefined {
  let a: Atom | undefined = parent;
  for (const t of types) {
    if (!a) return undefined;
    a = child(b, a, t);
  }
  return a;
}

/** Bytes per audio frame set (all channels) for constant-rate codecs; null when unknown. */
function audioBytes(codec: string, channels: number, bits: number, frames: number): number | null {
  switch (codec) {
    case 'ima4':
      return Math.ceil(frames / 64) * 34 * channels;
    case 'raw ':
    case 'twos':
    case 'sowt':
    case 'NONE':
      return frames * channels * (bits >> 3 || 1);
    case 'MAC3':
      return Math.ceil(frames / 6) * 2 * channels;
    case 'MAC6':
      return Math.ceil(frames / 6) * channels;
    case 'ulaw':
    case 'alaw':
      return frames * channels;
    default:
      return null;
  }
}

function parseTrack(file: Uint8Array, m: Uint8Array, trak: Atom, movieScale: number): VideoTrack | AudioTrack | null {
  const dv = new DataView(m.buffer, m.byteOffset, m.byteLength);
  // The edit list places stretches of the track's media on the movie timeline. Empty edits (media
  // time -1) are gaps; that's how some clips chain several video tracks one after another.
  const mdhdAt = path(m, trak, 'mdia', 'mdhd');
  const mediaScale = (mdhdAt && dv.getUint32(mdhdAt.start + 12)) || 1;
  const edits: Edit[] = [];
  const elst = path(m, trak, 'edts', 'elst');
  if (elst) {
    let at = 0;
    for (let i = 0, n = dv.getUint32(elst.start + 4); i < n; i++) {
      const duration = dv.getUint32(elst.start + 8 + i * 12) / movieScale;
      const media = dv.getInt32(elst.start + 12 + i * 12);
      edits.push({ at, media: media < 0 ? -1 : media / mediaScale, duration });
      at += duration;
    }
  }
  const start = edits.find((e) => e.media >= 0)?.at ?? 0;
  const mdia = child(m, trak, 'mdia');
  const mdhd = mdia && child(m, mdia, 'mdhd');
  const hdlr = mdia && child(m, mdia, 'hdlr');
  const stbl = mdia && path(m, mdia, 'minf', 'stbl');
  if (!mdia || !mdhd || !hdlr || !stbl) return null;
  const timescale = dv.getUint32(mdhd.start + 12) || 1;
  const subtype = latin1.decode(m.subarray(hdlr.start + 8, hdlr.start + 12));
  const stsd = child(m, stbl, 'stsd');
  const stts = child(m, stbl, 'stts');
  const stsc = child(m, stbl, 'stsc');
  const stsz = child(m, stbl, 'stsz');
  const stco = child(m, stbl, 'stco');
  const co64 = child(m, stbl, 'co64');
  const stss = child(m, stbl, 'stss');
  if (!stsd || !stts || !stsc || !stsz || !(stco || co64)) return null;
  if (dv.getUint32(stsd.start + 4) < 1) return null;

  const e = stsd.start + 8; // first sample description
  const codec = latin1.decode(m.subarray(e + 4, e + 8));

  // Chunk offsets and the sample-to-chunk runs.
  const chunkCount = dv.getUint32((stco ?? co64!).start + 4);
  const chunkOffset = (i: number) =>
    stco ? dv.getUint32(stco.start + 8 + i * 4) : dv.getUint32(co64!.start + 8 + i * 8) * 2 ** 32 + dv.getUint32(co64!.start + 12 + i * 8);
  const runs: { first: number; per: number; desc: number }[] = [];
  for (let i = 0, n = dv.getUint32(stsc.start + 4); i < n; i++) {
    runs.push({ first: dv.getUint32(stsc.start + 8 + i * 12) - 1, per: dv.getUint32(stsc.start + 12 + i * 12), desc: Math.max(0, dv.getUint32(stsc.start + 16 + i * 12) - 1) });
  }
  const runOf = (chunk: number) => {
    let run = runs[0];
    for (const r of runs) {
      if (r.first > chunk) break;
      run = r;
    }
    return run;
  };
  const perChunk = (chunk: number) => runOf(chunk)?.per ?? 0;
  const uniform = dv.getUint32(stsz.start + 4);
  const sampleCount = dv.getUint32(stsz.start + 8);

  if (subtype === 'soun') {
    const version = dv.getUint16(e + 16);
    const channels = dv.getUint16(e + 24) || 1;
    const bits = dv.getUint16(e + 26) || 8;
    const rate = dv.getUint32(e + 32) / 65536;
    const v1 = version === 1 ? { perPacket: dv.getUint32(e + 36), bytesPerFrame: dv.getUint32(e + 44) } : null;
    const chunks: AudioTrack['chunks'] = [];
    let frames = 0;
    for (let c = 0; c < chunkCount; c++) {
      const n = perChunk(c);
      let size = audioBytes(codec, channels, bits, n);
      if (size === null && v1 && v1.perPacket) size = Math.ceil(n / v1.perPacket) * v1.bytesPerFrame;
      if (size === null) size = n * uniform;
      const offset = chunkOffset(c);
      if (offset + size > file.length) size = Math.max(0, file.length - offset);
      chunks.push({ offset, size, frames: n });
      frames += n;
    }
    return { kind: 'audio', codec, channels, bits, rate, blockAlign: v1?.bytesPerFrame ?? 0, chunks, frames, start, duration: rate ? frames / rate : 0 };
  }
  if (subtype !== 'vide') return null;

  const width = dv.getUint16(e + 32);
  const height = dv.getUint16(e + 34);
  const depthField = dv.getUint16(e + 82);
  const depth = depthField & 0x1f || 32;
  const paletteAt = (e: number): Uint8Array | undefined => {
    const field = dv.getUint16(e + 82);
    const depth = field & 0x1f;
    if (!depth || depth > 8) return undefined;
    const colours = 1 << depth;
    const palette = new Uint8Array(256 * 3);
    const greys = () => {
      for (let i = 0; i < colours; i++) palette.fill(255 - Math.round((i * 255) / (colours - 1)), i * 3, i * 3 + 3);
    };
    if (field & 0x20) greys();
    else if (dv.getInt16(e + 84) === 0) {
      // Embedded colour table: seed(4) flags(2) size-1(2), then [index(2) r(2) g(2) b(2)]...
      const n = dv.getUint16(e + 92) + 1;
      for (let i = 0; i < n && i < 256; i++) {
        const c = e + 94 + i * 8;
        if (c + 8 > stsd.end) break;
        let idx = dv.getUint16(c);
        if (idx > 255) idx = i;
        palette[idx * 3] = m[c + 2];
        palette[idx * 3 + 1] = m[c + 4];
        palette[idx * 3 + 2] = m[c + 6];
      }
    } else if (depth === 8) {
      // Default Macintosh 8-bit palette: a 6x6x6 cube (white first), then red, green, blue and grey ramps.
      let i = 0;
      const lv = [255, 204, 153, 102, 51, 0];
      for (const r of lv) for (const g of lv) for (const b of lv) if (i < 215) palette.set([r, g, b], i++ * 3);
      const ramp = [238, 221, 187, 170, 136, 119, 85, 68, 34, 17];
      for (const ch of [0, 1, 2]) for (const v of ramp) palette[i++ * 3 + ch] = v;
      for (const v of ramp) palette.fill(v, i * 3, i++ * 3 + 3);
    } else greys();
    return palette;
  };
  const palettes: (Uint8Array | undefined)[] = [];
  for (let i = 0, at = e, n = dv.getUint32(stsd.start + 4); i < n && at + 86 <= stsd.end; i++) {
    palettes.push(paletteAt(at));
    const size = dv.getUint32(at);
    if (size < 86) break;
    at += size;
  }

  const keys = new Set<number>();
  if (stss) for (let i = 0, n = dv.getUint32(stss.start + 4); i < n; i++) keys.add(dv.getUint32(stss.start + 8 + i * 4) - 1);
  const samples: Sample[] = [];
  let s = 0;
  for (let c = 0; c < chunkCount && s < sampleCount; c++) {
    let offset = chunkOffset(c);
    const desc = Math.min(palettes.length - 1, runOf(c)?.desc ?? 0);
    for (let k = perChunk(c); k > 0 && s < sampleCount; k--, s++) {
      const size = uniform || dv.getUint32(stsz.start + 12 + s * 4);
      samples.push({ offset, size, time: 0, duration: 0, key: !stss || keys.has(s), desc });
      offset += size;
    }
  }
  let t = 0;
  s = 0;
  for (let i = 0, n = dv.getUint32(stts.start + 4); i < n; i++) {
    const count = dv.getUint32(stts.start + 8 + i * 8);
    const delta = dv.getUint32(stts.start + 12 + i * 8);
    for (let k = 0; k < count && s < samples.length; k++, s++) {
      samples[s].time = t / timescale;
      samples[s].duration = delta / timescale;
      t += delta;
    }
  }
  return { kind: 'video', codec, width, height, depth, gray: !!(depthField & 0x20), palette: palettes[samples[0]?.desc ?? 0], palettes, samples, start, edits: edits.length ? edits : [{ at: 0, media: 0, duration: t / timescale }], duration: t / timescale };
}

export function parseMovie(file: Uint8Array): Movie {
  let moovBytes = file;
  let moov: Atom | undefined;
  for (const a of atoms(file, 0, file.length)) if (a.type === 'moov') moov = a;
  if (!moov) throw new Error('not a QuickTime movie');
  const cmov = child(file, moov, 'cmov');
  if (cmov) {
    const dcom = child(file, cmov, 'dcom');
    const cmvd = child(file, cmov, 'cmvd');
    if (!cmvd || !dcom || latin1.decode(file.subarray(dcom.start, dcom.start + 4)) !== 'zlib') throw new Error('unsupported compressed movie header');
    moovBytes = unzlibSync(file.subarray(cmvd.start + 4, cmvd.end));
    moov = undefined;
    for (const a of atoms(moovBytes, 0, moovBytes.length)) if (a.type === 'moov') moov = a;
    if (!moov) throw new Error('bad compressed movie header');
  }
  const mvhd = child(moovBytes, moov, 'mvhd');
  const movieScale = (mvhd && new DataView(moovBytes.buffer, moovBytes.byteOffset).getUint32(mvhd.start + 12)) || 600;
  const tracks: (VideoTrack | AudioTrack)[] = [];
  for (const a of atoms(moovBytes, moov.start, moov.end)) {
    if (a.type !== 'trak') continue;
    const t = parseTrack(file, moovBytes, a, movieScale);
    if (t) tracks.push(t);
  }
  const videos = tracks.filter((t): t is VideoTrack => t.kind === 'video' && t.samples.length > 0);
  // The picture size is that of the largest track; the others are drawn into the same frame.
  let video: VideoTrack | undefined;
  for (const t of videos) if (!video || t.width * t.height > video.width * video.height) video = t;
  const audio = tracks.find((t): t is AudioTrack => t.kind === 'audio' && t.frames > 0);
  const header = mvhd ? new DataView(moovBytes.buffer, moovBytes.byteOffset).getUint32(mvhd.start + 16) / movieScale : 0;
  const duration = header > 0 ? header : Math.max(0, ...tracks.map((t) => t.start + t.duration));
  return { duration, video, videos, audio, tracks };
}
