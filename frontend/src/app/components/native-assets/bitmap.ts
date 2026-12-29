export interface Bitmap {
  width: number;
  height: number;
}

// Inspect the actual header before allowing the browser to decode a raster.
export function dimensions(type: string, hex: string): Bitmap | null {
  if (hex.length > 2 * 1024 * 1024 || hex.length % 2 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const data = hex.toLowerCase();
  const size = data.length / 2;
  const uint = (offset: number, length: number): number =>
    offset + length <= size ? parseInt(data.slice(offset * 2, (offset + length) * 2), 16) : NaN;
  const bounded = (width: number, height: number): Bitmap | null =>
    width > 0 && width <= 2048 && height > 0 && height <= 2048 ? { width, height } : null;
  // Support a conservative subset: VP8X, alpha, then a single lossy key frame.
  if (type === 'image/webp' && data.startsWith('52494646') && size >= 56 &&
      data.slice(16, 48) === '57454250565038580a00000010000000') {
    const le = (offset: number, length: number): number => {
      let n = 0;
      for (let i = length - 1; i >= 0; i--) { n = n * 256 + uint(offset + i, 1); }
      return n;
    };
    const canvas = bounded(le(24, 3) + 1, le(27, 3) + 1);
    if (!canvas || le(4, 4) !== size - 8 || uint(30, 4) !== 0x414c5048) { return null; }
    const alpha = le(34, 4);
    const pos = 38 + alpha + alpha % 2;
    if (alpha < 2 || pos > size - 18 || uint(pos, 4) !== 0x56503820) { return null; }
    const frame = le(pos + 4, 4);
    if (frame < 10 || pos + 8 + frame + frame % 2 !== size ||
        (uint(pos + 8, 1) & 1) !== 0 || uint(pos + 11, 3) !== 0x9d012a ||
        le(pos + 14, 2) !== canvas.width || le(pos + 16, 2) !== canvas.height) {
      return null;
    }
    return canvas;
  }
  if (
    type === 'image/png' &&
    data.startsWith('89504e470d0a1a0a0000000d49484452') &&
    data.endsWith('0000000049454e44ae426082')
  ) {
    let found = false;
    for (let at = 33; at <= size - 12; ) {
      const length = uint(at, 4);
      const code = uint(at + 4, 4);
      if (at + length + 12 > size || code === 0x6163544c || code === 0x49484452) {
        return null;
      }
      if (code === 0x49444154) {
        found = true;
      }
      if (code === 0x49454e44) {
        return found && at + 12 === size ? bounded(uint(16, 4), uint(20, 4)) : null;
      }
      at += length + 12;
    }
  }
  if (type === 'image/jpeg' && data.startsWith('ffd8') && data.endsWith('ffd9')) {
    for (let at = 2; at < size - 8; ) {
      if (uint(at, 1) !== 0xff) {
        break;
      }
      const code = uint(at + 1, 1);
      const length = uint(at + 2, 2);
      if (length < 2 || at + 2 + length > size || code === 0xda) {
        break;
      }
      if (code === 0xc0 || code === 0xc1 || code === 0xc2) {
        return length >= 11 ? bounded(uint(at + 7, 2), uint(at + 5, 2)) : null;
      }
      at += 2 + length;
    }
  }
  return null;
}
