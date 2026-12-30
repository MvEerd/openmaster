// Windows BMP decoder covering what the CyberMaster data uses:
// 8-bit palettised (BI_RGB and BI_RLE8, e.g. the *.msk hit masks), 24-bit and 16-bit (555) BI_RGB.

export interface Bitmap {
  width: number;
  height: number;
  /** RGBA pixels, top-down. */
  rgba: Uint8ClampedArray;
  /** Palette indices, top-down (8-bit images only). Used for hit masks: index == button id. */
  indices?: Uint8Array;
}

export function decodeBmp(buf: ArrayBuffer): Bitmap {
  const v = new DataView(buf);
  if (v.getUint16(0, true) !== 0x4d42) throw new Error('not a BMP');
  const dataOffset = v.getUint32(10, true);
  const headerSize = v.getUint32(14, true);
  const width = v.getInt32(18, true);
  const rawHeight = v.getInt32(22, true);
  const bpp = v.getUint16(28, true);
  const compression = v.getUint32(30, true);
  let colors = v.getUint32(46, true);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  const bytes = new Uint8Array(buf);

  const rgba = new Uint8ClampedArray(width * height * 4);
  const rowOf = (y: number) => (topDown ? y : height - 1 - y);

  if (bpp === 8) {
    if (!colors) colors = 256;
    const palOff = 14 + headerSize;
    const pal = new Uint8Array(colors * 4);
    for (let i = 0; i < colors; i++) {
      pal[i * 4] = bytes[palOff + i * 4 + 2];
      pal[i * 4 + 1] = bytes[palOff + i * 4 + 1];
      pal[i * 4 + 2] = bytes[palOff + i * 4];
      pal[i * 4 + 3] = 255;
    }
    const indices = new Uint8Array(width * height);
    if (compression === 1) decodeRle8(bytes, dataOffset, width, height, indices, topDown);
    else {
      const stride = (width + 3) & ~3;
      for (let y = 0; y < height; y++) {
        const src = dataOffset + y * stride;
        indices.set(bytes.subarray(src, src + width), rowOf(y) * width);
      }
    }
    for (let i = 0; i < indices.length; i++) {
      const p = indices[i] * 4;
      rgba[i * 4] = pal[p];
      rgba[i * 4 + 1] = pal[p + 1];
      rgba[i * 4 + 2] = pal[p + 2];
      rgba[i * 4 + 3] = 255;
    }
    return { width, height, rgba, indices };
  }

  if ((bpp === 24 || bpp === 16) && compression === 0) {
    const bytesPP = bpp / 8;
    const stride = (width * bytesPP + 3) & ~3;
    for (let y = 0; y < height; y++) {
      const row = dataOffset + y * stride;
      const dst = rowOf(y) * width * 4;
      for (let x = 0; x < width; x++) {
        const o = dst + x * 4;
        if (bpp === 24) {
          const s = row + x * 3;
          rgba[o] = bytes[s + 2];
          rgba[o + 1] = bytes[s + 1];
          rgba[o + 2] = bytes[s];
        } else {
          const px = v.getUint16(row + x * 2, true);
          rgba[o] = ((px >> 10) & 31) * 255 / 31;
          rgba[o + 1] = ((px >> 5) & 31) * 255 / 31;
          rgba[o + 2] = (px & 31) * 255 / 31;
        }
        rgba[o + 3] = 255;
      }
    }
    return { width, height, rgba };
  }

  throw new Error(`unsupported BMP: ${bpp} bpp, compression ${compression}`);
}

function decodeRle8(b: Uint8Array, off: number, w: number, h: number, out: Uint8Array, topDown: boolean) {
  let x = 0;
  let y = 0;
  let p = off;
  const put = (val: number) => {
    if (x < w && y < h) out[(topDown ? y : h - 1 - y) * w + x] = val;
    x++;
  };
  while (p < b.length) {
    const n = b[p++];
    const c = b[p++];
    if (n > 0) {
      for (let i = 0; i < n; i++) put(c);
    } else if (c === 0) {
      x = 0;
      y++;
    } else if (c === 1) {
      return;
    } else if (c === 2) {
      x += b[p++];
      y += b[p++];
    } else {
      for (let i = 0; i < c; i++) put(b[p++]);
      if (c & 1) p++; // runs are word aligned
    }
  }
}
