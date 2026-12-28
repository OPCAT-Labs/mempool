export function fitArtwork(type: string, image: HTMLImageElement): string | null {
  if (type === 'image/jpeg' || image.naturalWidth !== image.naturalHeight) { return null; }
  const canvas = image.ownerDocument.createElement('canvas');
  const n = canvas.width = canvas.height = 160;
  try {
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, n, n);
    const rgba = ctx.getImageData(0, 0, n, n).data;
    let x = n, y = n, right = 0, bottom = 0;
    for (let i = 0; i < n * n; i++) {
      if (rgba[4 * i + 3] < 4) { continue; }
      const u = i % n, v = Math.floor(i / n);
      x = Math.min(x, u);
      y = Math.min(y, v);
      right = Math.max(right, u + 1);
      bottom = Math.max(bottom, v + 1);
    }
    const size = Math.max(right - x, bottom - y);
    if (size > 0 && size < n * .85) {
      return 'scale(' + Math.min(6, n * .91 / size) + ') translate(' +
        ((n - x - right) * 50 / n) + '%, ' + ((n - y - bottom) * 50 / n) + '%)';
    }
  } catch {
    // Canvas can be disabled independently of image decoding.
  }
  return null;
}
