// Pasted and dropped pictures are stored compactly: opaque bitmaps become JPEG, and anything past MAX_EDGE is scaled down.
// PNGs with transparency, small pictures, GIFs, SVGs and already-small JPEGs keep their original bytes.
(function (root) {
  const MAX_EDGE = 3000, KEEP_BELOW = 256 * 1024, QUALITY = 0.85;
  const RASTER = new Set(['image/png', 'image/bmp', 'image/jpeg', 'image/webp']);

  function browserEnvironment() {
    return {
      createBitmap: blob => createImageBitmap(blob),
      surface(width, height) {
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        return {
          draw: bitmap => context.drawImage(bitmap, 0, 0, width, height),
          hasAlpha() {
            const data = context.getImageData(0, 0, width, height).data;
            for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return true;
            return false;
          },
          encode: (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality)),
          release() { canvas.width = canvas.height = 0; },
        };
      },
    };
  }

  // Resolves to the blob to store: the original when re-encoding would not help.
  async function prepare(file, env = browserEnvironment()) {
    const type = file.type;
    if (!RASTER.has(type) || !(file.size >= KEEP_BELOW)) return file;
    let bitmap;
    try { bitmap = await env.createBitmap(file); } catch { return file; }
    let surface;
    try {
      const longest = Math.max(bitmap.width, bitmap.height);
      if (!(longest > 0)) return file;
      const scale = Math.min(1, MAX_EDGE / longest), scaled = scale < 1;
      if (!scaled && (type === 'image/jpeg' || type === 'image/webp')) return file;
      surface = env.surface(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
      surface.draw(bitmap);
      const opaque = !surface.hasAlpha();
      const outType = opaque ? 'image/jpeg' : type === 'image/webp' ? 'image/webp' : 'image/png';
      if (!opaque && !scaled && type !== 'image/bmp') return file;
      const out = await surface.encode(outType, outType === 'image/png' ? undefined : QUALITY);
      if (!out || out.type !== outType) return file;
      return !scaled && out.size >= file.size ? file : out;
    } catch { return file; }
    finally { surface?.release?.(); bitmap?.close?.(); }
  }

  const api = { MAX_EDGE, KEEP_BELOW, QUALITY, prepare };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteMindPasteImage = api;
})(typeof window === 'undefined' ? globalThis : window);
