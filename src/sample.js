// Ambil warna latar & warna teks dari piksel canvas hasil render.
/**
 * @returns {{bg:number[], fg:number[]}|null}
 * opsi ring: hanya sampling pita di tepi kotak (lebar ring px) -> untuk warna sekitar gambar.
 */
export function sampleBox(canvas, x, y, w, h, opt = {}) {
  x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
  w = Math.min(canvas.width - x, Math.ceil(w)); h = Math.min(canvas.height - y, Math.ceil(h));
  if (w < 1 || h < 1) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(x, y, w, h);
  const buckets = new Map();
  const ring = opt.ring || 0;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (ring && i >= ring && i < w - ring && j >= ring && j < h - ring) continue;
      const p = (j * w + i) * 4;
      const k = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3);
      const b = buckets.get(k);
      if (b) { b.n++; b.r += data[p]; b.g += data[p + 1]; b.b += data[p + 2]; }
      else buckets.set(k, { n: 1, r: data[p], g: data[p + 1], b: data[p + 2] });
    }
  }
  let top = null;
  for (const b of buckets.values()) if (!top || b.n > top.n) top = b;
  if (!top) return null;
  const bg = [top.r / top.n, top.g / top.n, top.b / top.n].map(Math.round);
  if (ring) return { bg, fg: [0, 0, 0] };
  // warna teks = piksel yang paling jauh dari latar
  let maxD = 0;
  const dist = (p) => Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]);
  for (let p = 0; p < data.length; p += 4) maxD = Math.max(maxD, dist(p));
  let fg = [0, 0, 0];
  if (maxD > 60) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let p = 0; p < data.length; p += 4) if (dist(p) >= maxD * 0.85) { r += data[p]; g += data[p + 1]; b += data[p + 2]; n++; }
    fg = [r / n, g / n, b / n].map(Math.round);
  } else {
    fg = bg.map((v) => 255 - v); // tak ada teks nyata; kontras sederhana
  }
  return { bg, fg };
}
