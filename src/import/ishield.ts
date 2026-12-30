// InstallShield 5 cabinet reader ("ISc(" files such as data1.cab). The game's installer keeps
// everything that isn't a movie in one of these. Layout follows the public unshield project's
// description of the format; only what a single-volume v5 cabinet needs is implemented.

import { inflateSync } from 'fflate';

export interface CabFile {
  /** File group, e.g. "Data Files" (the installer's destination set). */
  group: string;
  /** Lower-case path inside the group with '/' separators. */
  path: string;
  size: number;
  compressedSize: number;
  flags: number;
  dataOffset: number;
}

const SIGNATURE = 0x28635349;
const FLAG_SPLIT = 1, FLAG_OBFUSCATED = 2, FLAG_COMPRESSED = 4, FLAG_INVALID = 8;
const latin1 = new TextDecoder('latin1');

export class Cabinet {
  readonly files: CabFile[] = [];
  readonly version: number;
  private bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 0x200 || dv.getUint32(0, true) !== SIGNATURE) throw new Error('Not an InstallShield cabinet');
    const version = dv.getUint32(4, true);
    this.version = version >>> 24 === 1 ? (version >>> 12) & 0xf : Math.floor((version & 0xffff) / 100);
    if (this.version > 5) throw new Error(`InstallShield ${this.version} cabinets are not supported`);
    const desc = dv.getUint32(12, true);
    const table = desc + dv.getUint32(desc + 0x0c, true);
    const dirCount = dv.getUint32(desc + 0x1c, true);
    const fileCount = dv.getUint32(desc + 0x28, true);
    const cstr = (at: number) => {
      let end = at;
      while (end < bytes.length && bytes[end]) end++;
      return latin1.decode(bytes.subarray(at, end));
    };
    const entry = (i: number) => table + dv.getUint32(table + i * 4, true);

    // File groups: 71 hash buckets of linked lists, each node pointing at a group descriptor.
    const groups: { name: string; first: number; last: number }[] = [];
    for (let i = 0; i < 71; i++) {
      let node = dv.getUint32(desc + 0x3e + i * 4, true);
      for (let guard = 0; node && guard < 1024; guard++) {
        const at = desc + node;
        const g = desc + dv.getUint32(at + 4, true);
        groups.push({ name: cstr(desc + dv.getUint32(g, true)), first: dv.getUint32(g + 0x4c, true), last: dv.getUint32(g + 0x50, true) });
        node = dv.getUint32(at + 8, true);
      }
    }

    for (let i = 0; i < fileCount; i++) {
      const p = entry(dirCount + i);
      const flags = dv.getUint16(p + 8, true);
      if (flags & FLAG_INVALID) continue;
      const name = cstr(table + dv.getUint32(p, true));
      const dir = cstr(entry(dv.getUint32(p + 4, true)));
      const size = dv.getUint32(p + 10, true);
      const dataOffset = dv.getUint32(p + 0x26, true);
      if (!name || !dataOffset) continue;
      const group = groups.find((g) => i >= g.first && i <= g.last)?.name ?? '';
      const path = (dir ? dir + '\\' + name : name).replace(/\\/g, '/').toLowerCase();
      this.files.push({ group, path, size, compressedSize: dv.getUint32(p + 14, true), flags, dataOffset });
    }
  }

  read(f: CabFile): Uint8Array {
    if (f.flags & (FLAG_SPLIT | FLAG_OBFUSCATED)) throw new Error(`unsupported cabinet entry: ${f.path}`);
    if (!(f.flags & FLAG_COMPRESSED)) return this.bytes.slice(f.dataOffset, f.dataOffset + f.size);
    // A run of [u16 length][raw deflate block], each expanding to at most 64 KiB.
    const out = new Uint8Array(f.size);
    let at = f.dataOffset, done = 0;
    const end = f.dataOffset + f.compressedSize;
    while (done < f.size && at + 2 <= end) {
      const n = this.bytes[at] | (this.bytes[at + 1] << 8);
      at += 2;
      const chunk = inflateSync(this.bytes.subarray(at, at + n), { out: new Uint8Array(Math.min(0x10000, f.size - done)) });
      out.set(chunk, done);
      done += chunk.length;
      at += n;
    }
    if (done !== f.size) throw new Error(`short cabinet entry: ${f.path} (${done} of ${f.size})`);
    return out;
  }
}
