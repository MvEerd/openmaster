// The imported game lives in the browser's private file system (OPFS) as one pack file plus an
// index of byte ranges. Nothing is uploaded anywhere; clearing site data removes it.

export interface GameIndex {
  version: 1;
  /** Volume label of the disc it came from. */
  label: string;
  importedAt: string;
  bytes: number;
  /** path -> [offset, size] in the pack. */
  files: Record<string, [number, number]>;
}

const DIR = 'openmaster';
const PACK = 'game.pack';
const INDEX = 'game.json';

interface WritableLike {
  write(data: Blob | BufferSource): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export function storageSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory && 'createWritable' in (globalThis.FileSystemFileHandle?.prototype ?? {});
}

async function dir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(DIR, { create });
  } catch {
    return null;
  }
}

export class GameStore {
  private pack: File;
  readonly index: GameIndex;

  private constructor(pack: File, index: GameIndex) {
    this.pack = pack;
    this.index = index;
  }

  /** The imported game, or null when there is none (or it is incomplete). */
  static async open(): Promise<GameStore | null> {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const d = await dir(false);
    if (!d) return null;
    try {
      const index = JSON.parse(await (await (await d.getFileHandle(INDEX)).getFile()).text()) as GameIndex;
      const pack = await (await d.getFileHandle(PACK)).getFile();
      if (index.version !== 1 || pack.size < index.bytes) return null;
      return new GameStore(pack, index);
    } catch {
      return null;
    }
  }

  static async remove(): Promise<void> {
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(DIR, { recursive: true });
    } catch {
      /* nothing stored */
    }
  }

  static async begin(): Promise<PackWriter> {
    if (!storageSupported()) throw new Error('This browser cannot store the game (no private file system). Use a current Chrome, Edge or Firefox.');
    await navigator.storage.persist?.().catch(() => false);
    const d = (await dir(true))!;
    await d.removeEntry(INDEX).catch(() => {});
    const handle = await d.getFileHandle(PACK, { create: true });
    const out = (await (handle as unknown as { createWritable(): Promise<WritableLike> }).createWritable()) as WritableLike;
    return new PackWriter(d, out);
  }

  has(path: string): boolean {
    return path in this.index.files;
  }

  get paths(): string[] {
    return Object.keys(this.index.files);
  }

  async read(path: string): Promise<ArrayBuffer> {
    const e = this.index.files[path];
    if (!e) throw new Error(`missing asset: ${path}`);
    return this.pack.slice(e[0], e[0] + e[1]).arrayBuffer();
  }
}

export class PackWriter {
  private files: Record<string, [number, number]> = {};
  private at = 0;
  private d: FileSystemDirectoryHandle;
  private out: WritableLike;

  constructor(d: FileSystemDirectoryHandle, out: WritableLike) {
    this.d = d;
    this.out = out;
  }

  get bytes(): number {
    return this.at;
  }

  /** Append a file; a later file with the same path replaces the earlier one. */
  async add(path: string, data: Blob | Uint8Array): Promise<void> {
    const size = data instanceof Blob ? data.size : data.byteLength;
    await this.out.write(data as Blob | BufferSource);
    this.files[path] = [this.at, size];
    this.at += size;
  }

  async finish(label: string): Promise<GameIndex> {
    await this.out.close();
    const index: GameIndex = { version: 1, label, importedAt: new Date().toISOString(), bytes: this.at, files: this.files };
    const handle = await this.d.getFileHandle(INDEX, { create: true });
    const w = (await (handle as unknown as { createWritable(): Promise<WritableLike> }).createWritable()) as WritableLike;
    await w.write(new Blob([JSON.stringify(index)]));
    await w.close();
    return index;
  }

  async abort(): Promise<void> {
    await this.out.abort?.().catch(() => {});
  }
}
