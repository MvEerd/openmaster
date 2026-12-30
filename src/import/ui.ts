// The disc importer as a self-contained widget: drop zone, progress, and the "ready" state.

import { discFromFiles, discFromImage, importDisc, ImportError } from './importer';
import type { Disc, Progress } from './importer';
import { GameStore, storageSupported } from './store';
import type { GameIndex } from './store';

const DISC_ICON =
  '<svg class="disc" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="24" cy="24" r="20"/><circle cx="24" cy="24" r="5"/><path d="M24 9a15 15 0 0 1 15 15" stroke-linecap="round" opacity=".6"/></svg>';
const TICK_ICON =
  '<svg class="tick" viewBox="0 0 34 34" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="17" cy="17" r="14"/><path d="m10.5 17.5 4.5 4.5 8.5-9.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const PHASES: Record<Progress['phase'], string> = {
  reading: 'Reading the disc…',
  movies: 'Copying movies and sounds…',
  installing: 'Unpacking the installer archive…',
  finishing: 'Finishing…',
};

const megabytes = (n: number) => `${Math.round(n / 1048576)} MB`;

interface Options {
  /** Where the "Play" button of the ready state goes; omit to hide it (already on the play page). */
  playHref?: string;
  /** Called after a successful import. */
  onImported?: (index: GameIndex) => void;
}

/** Recursively collect dropped files, keeping their paths (for a dropped disc folder). */
async function droppedFiles(items: DataTransferItemList): Promise<{ path: string; file: File }[]> {
  const out: { path: string; file: File }[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      out.push({ path: entry.fullPath, file });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    }
  };
  const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  for (const e of entries) await walk(e);
  return out;
}

export function mountImporter(root: HTMLElement, opts: Options = {}): void {
  root.classList.add('importer');

  const showReady = (index: GameIndex) => {
    const when = new Date(index.importedAt).toLocaleDateString(undefined, { dateStyle: 'medium' });
    root.innerHTML = `
      <div class="game-ready">${TICK_ICON}
        <div><strong>Your disc is ready</strong><span>${Object.keys(index.files).length.toLocaleString()} files · ${megabytes(index.bytes)} · imported ${when} · kept only in this browser</span></div>
        ${opts.playHref ? `<a class="button primary" href="${opts.playHref}">Play</a>` : ''}
        <button type="button" class="quiet" data-act="remove">Remove</button>
      </div>`;
    root.querySelector<HTMLButtonElement>('[data-act=remove]')!.onclick = async () => {
      if (!confirm('Remove the imported game from this browser? Your disc image is not touched; you can import it again any time.')) return;
      await GameStore.remove();
      showDrop();
    };
  };

  const showDrop = (problem = '') => {
    if (!storageSupported()) {
      root.innerHTML = '<p class="problem">This browser cannot store the game (it lacks a writable private file system). Use a current Chrome, Edge or Firefox.</p>';
      return;
    }
    root.innerHTML = `
      <div class="dropzone" role="button" tabindex="0" aria-label="Choose your CyberMaster disc image">
        ${DISC_ICON}
        <strong>Drop your CyberMaster disc image here</strong>
        <span>An <b>.iso</b> or <b>.bin</b> of the original CD-ROM, or click to choose it. It is read in your browser and never uploaded.</span>
      </div>
      <div class="alt">No image? <button type="button" class="quiet" data-act="folder">Choose the mounted disc’s folder</button></div>
      ${problem ? `<p class="problem" role="alert"></p>` : ''}
      <input type="file" data-in="image" accept=".iso,.bin,.img,application/x-iso9660-image" hidden />
      <input type="file" data-in="folder" webkitdirectory hidden />`;
    if (problem) root.querySelector('.problem')!.textContent = problem;
    const zone = root.querySelector<HTMLElement>('.dropzone')!;
    const image = root.querySelector<HTMLInputElement>('[data-in=image]')!;
    const folder = root.querySelector<HTMLInputElement>('[data-in=folder]')!;
    zone.onclick = () => image.click();
    zone.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        image.click();
      }
    };
    root.querySelector<HTMLButtonElement>('[data-act=folder]')!.onclick = () => folder.click();
    image.onchange = () => image.files?.[0] && run(() => discFromImage(image.files![0]));
    folder.onchange = () => {
      const files = [...(folder.files ?? [])].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
      if (files.length) run(async () => discFromFiles(files));
    };
    zone.ondragover = (e) => {
      e.preventDefault();
      zone.classList.add('over');
    };
    zone.ondragleave = () => zone.classList.remove('over');
    zone.ondrop = (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      const dt = e.dataTransfer;
      if (!dt) return;
      const single = dt.files.length === 1 && dt.items[0]?.webkitGetAsEntry?.()?.isFile !== false ? dt.files[0] : null;
      if (single) run(() => discFromImage(single));
      else {
        const pending = droppedFiles(dt.items);
        run(async () => discFromFiles(await pending));
      }
    };
  };

  const run = async (open: () => Promise<Disc>) => {
    root.innerHTML = `
      <div class="progress" role="status" aria-live="polite">
        <div class="row"><strong data-p="phase">Reading the disc…</strong><span data-p="amount"></span></div>
        <div class="bar"><i></i></div>
        <div class="file" data-p="file">&nbsp;</div>
      </div>`;
    const phase = root.querySelector<HTMLElement>('[data-p=phase]')!;
    const amount = root.querySelector<HTMLElement>('[data-p=amount]')!;
    const file = root.querySelector<HTMLElement>('[data-p=file]')!;
    const bar = root.querySelector<HTMLElement>('.bar i')!;
    let last = 0;
    try {
      const disc = await open();
      const index = await importDisc(disc, (p) => {
        const now = performance.now();
        if (now - last < 60 && p.phase !== 'finishing') return;
        last = now;
        phase.textContent = PHASES[p.phase];
        amount.textContent = p.total > 1 ? `${megabytes(p.done)} of ${megabytes(p.total)}` : '';
        bar.style.width = `${p.total ? (100 * p.done) / p.total : 0}%`;
        file.textContent = p.file || '\u00a0';
      });
      showReady(index);
      opts.onImported?.(index);
    } catch (e) {
      console.error(e);
      const known = e instanceof ImportError || (e instanceof Error && /ISO 9660/.test(e.message));
      showDrop(known ? (e as Error).message : `The import failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  root.innerHTML = '<div class="progress"><div class="row"><span>Checking for an imported disc…</span></div></div>';
  void GameStore.open().then(async (store) => {
    // Development aid: ?disc=<url> imports a disc image served by the dev server (see vite.config.ts).
    const dev = import.meta.env.DEV ? new URLSearchParams(location.search).get('disc') : null;
    if (dev && !store) return run(async () => discFromImage(await (await fetch(dev)).blob()));
    if (store) showReady(store.index);
    else showDrop();
  });
}
