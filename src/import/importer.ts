// Turns the user's own disc (an .iso / .bin image, or the files of a mounted disc) into the game
// pack kept in this browser. Mirrors what the original installer did: movies stay on the "CD",
// everything else comes out of the InstallShield cabinet.

import { Cabinet } from './ishield.ts';
import { Iso } from './iso9660.ts';
import { blobSource } from './source.ts';
import { GameStore } from './store.ts';
import type { GameIndex } from './store.ts';

/** A file on the disc, however we got at it. */
export interface DiscEntry {
  /** Lower-case path relative to the disc root, '/' separated. */
  path: string;
  size: number;
  data(): Promise<Blob | Uint8Array>;
}

export interface Disc {
  label: string;
  entries: DiscEntry[];
}

export interface Progress {
  phase: 'reading' | 'movies' | 'installing' | 'finishing';
  done: number;
  total: number;
  file: string;
}

/** Disc folders that hold game data; the rest of the disc is the installer and its runtimes. */
const DISC_DIRS = ['area15', 'city', 'coloseum', 'extro', 'garage', 'intro', 'shared', 'spaceprt', 'tower'];
const SKIP = /\.(exe|dll|ocx)$|(^|\/)errlog\.txt$/;

export async function discFromImage(file: Blob): Promise<Disc> {
  const iso = await Iso.open(blobSource(file));
  return {
    label: iso.volume,
    entries: iso.files.map((f) => ({
      path: f.path,
      size: f.size,
      data: async () => iso.blob(f, file) ?? iso.read(f),
    })),
  };
}

/** Files picked as a folder (or dropped): paths are relative to whatever folder holds data1.cab. */
export function discFromFiles(files: { path: string; file: File }[]): Disc {
  const norm = files.map((f) => ({ path: f.path.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase(), file: f.file }));
  const cab = norm.find((f) => /(^|\/)data1\.cab$/.test(f.path));
  const root = cab ? cab.path.slice(0, -'data1.cab'.length) : '';
  return {
    label: 'folder',
    entries: norm
      .filter((f) => f.path.startsWith(root))
      .map((f) => ({ path: f.path.slice(root.length), size: f.file.size, data: async () => f.file })),
  };
}

export class ImportError extends Error {}

export async function importDisc(disc: Disc, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<GameIndex> {
  const cabEntry = disc.entries.find((e) => e.path === 'data1.cab');
  const movies = disc.entries.filter((e) => DISC_DIRS.includes(e.path.split('/')[0]) && e.path.includes('/') && !SKIP.test(e.path));
  if (!cabEntry || movies.length < 100) {
    throw new ImportError(
      disc.entries.length
        ? 'This does not look like the CyberMaster CD-ROM: it has no data1.cab next to the area15, city, garage… folders.'
        : 'No files found in that disc image.',
    );
  }
  onProgress({ phase: 'reading', done: 0, total: 1, file: 'data1.cab' });
  const cabData = await cabEntry.data();
  let cab: Cabinet;
  try {
    cab = new Cabinet(cabData instanceof Blob ? new Uint8Array(await cabData.arrayBuffer()) : cabData);
  } catch (e) {
    throw new ImportError(`The installer archive on this disc could not be read (${e instanceof Error ? e.message : e}).`);
  }
  const installed = cab.files.filter((f) => !SKIP.test(f.path));
  const total = movies.reduce((a, e) => a + e.size, 0) + installed.reduce((a, f) => a + f.size, 0);
  let done = 0;

  const pack = await GameStore.begin();
  try {
    for (const e of movies) {
      if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
      onProgress({ phase: 'movies', done, total, file: e.path });
      await pack.add(e.path, await e.data());
      done += e.size;
    }
    // Installed files replace disc copies with the same path, as on a real installation.
    let n = 0;
    for (const f of installed) {
      if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
      let path = f.path;
      if (f.group === 'Shared Files') path = 'modules/' + path;
      else if (f.group === 'User Files') path = path.replace(/^userdata\//, '');
      await pack.add(path, cab.read(f));
      done += f.size;
      if (++n % 8 === 0) {
        onProgress({ phase: 'installing', done, total, file: path });
        await new Promise((r) => setTimeout(r)); // let the page repaint
      }
    }
    onProgress({ phase: 'finishing', done: total, total, file: '' });
    return await pack.finish(disc.label);
  } catch (e) {
    await pack.abort();
    await GameStore.remove();
    if (e instanceof DOMException && e.name === 'QuotaExceededError') throw new ImportError('Not enough browser storage: the game needs about 700 MB free.');
    throw e;
  }
}
