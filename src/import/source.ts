// Random-access byte source: a File in the browser, a file descriptor in Node tests.

export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
  };
}

export function bytesSource(bytes: Uint8Array): ByteSource {
  return { size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) };
}

/** A window into another source (a file inside a disc image). */
export function sliceSource(parent: ByteSource, start: number, size: number): ByteSource {
  return { size, read: (offset, length) => parent.read(start + offset, Math.min(length, size - offset)) };
}
