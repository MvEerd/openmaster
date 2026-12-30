// Minimal ISO 9660 reader: enough to list and read the files of a data CD image.
// Handles plain 2048-byte-sector images and raw 2352-byte-sector (.bin, MODE1 / MODE2 form 1) images.

import type { ByteSource } from './source.ts';

export interface IsoFile {
  /** Lower-case path with '/' separators and without the ";1" version suffix. */
  path: string;
  offset: number;
  size: number;
}

interface Geometry {
  sector: number;
  header: number;
}

const latin1 = new TextDecoder('latin1');

async function detect(src: ByteSource): Promise<Geometry> {
  for (const g of [{ sector: 2048, header: 0 }, { sector: 2352, header: 16 }, { sector: 2352, header: 24 }, { sector: 2336, header: 8 }]) {
    const at = 16 * g.sector + g.header;
    if (at + 6 > src.size) continue;
    const b = await src.read(at, 6);
    if (b[0] === 1 && latin1.decode(b.subarray(1, 6)) === 'CD001') return g;
  }
  throw new Error('Not an ISO 9660 disc image');
}

export class Iso {
  private src: ByteSource;
  private geo: Geometry;
  readonly volume: string;
  readonly files: IsoFile[];

  private constructor(src: ByteSource, geo: Geometry, volume: string, files: IsoFile[]) {
    this.src = src;
    this.geo = geo;
    this.volume = volume;
    this.files = files;
  }

  static async open(src: ByteSource): Promise<Iso> {
    const geo = await detect(src);
    const sectors = async (lba: number, bytes: number) => {
      if (geo.sector === 2048) return src.read(lba * 2048, bytes);
      const out = new Uint8Array(bytes);
      for (let done = 0; done < bytes; done += 2048, lba++) {
        out.set(await src.read(lba * geo.sector + geo.header, Math.min(2048, bytes - done)), done);
      }
      return out;
    };
    const pvd = await sectors(16, 2048);
    const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
    const volume = latin1.decode(pvd.subarray(40, 72)).trim();
    const files: IsoFile[] = [];
    const seen = new Set<number>();
    const walk = async (lba: number, size: number, path: string, depth: number): Promise<void> => {
      if (seen.has(lba) || depth > 16) return;
      seen.add(lba);
      const buf = await sectors(lba, size);
      const dv = view(buf);
      let o = 0;
      while (o < size) {
        const len = buf[o];
        if (!len) {
          o = (Math.floor(o / 2048) + 1) * 2048; // records never span sectors
          continue;
        }
        const eLba = dv.getUint32(o + 2, true);
        const eSize = dv.getUint32(o + 10, true);
        const flags = buf[o + 25];
        const nameLen = buf[o + 32];
        let name = latin1.decode(buf.subarray(o + 33, o + 33 + nameLen));
        o += len;
        if (nameLen === 1 && (name === '\0' || name === '\x01')) continue;
        name = name.replace(/;\d+$/, '').replace(/\.$/, '').toLowerCase();
        if (flags & 2) await walk(eLba, eSize, path + name + '/', depth + 1);
        else files.push({ path: path + name, offset: eLba, size: eSize });
      }
    };
    await walk(view(pvd).getUint32(158, true), view(pvd).getUint32(166, true), '', 0);
    return new Iso(src, geo, volume, files);
  }

  find(path: string): IsoFile | undefined {
    const p = path.toLowerCase();
    return this.files.find((f) => f.path === p);
  }

  /** The file as a slice of the image, when the image stores it contiguously (plain 2048-byte sectors). */
  blob(file: IsoFile, image: Blob): Blob | null {
    return this.geo.sector === 2048 ? image.slice(file.offset * 2048, file.offset * 2048 + file.size) : null;
  }

  async read(file: IsoFile): Promise<Uint8Array> {
    if (this.geo.sector === 2048) return this.src.read(file.offset * 2048, file.size);
    const out = new Uint8Array(file.size);
    let lba = file.offset;
    for (let done = 0; done < file.size; done += 2048, lba++) {
      out.set(await this.src.read(lba * this.geo.sector + this.geo.header, Math.min(2048, file.size - done)), done);
    }
    return out;
  }
}
