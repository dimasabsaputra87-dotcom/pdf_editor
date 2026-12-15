// Bandingkan tampilan font yang dipakai (hasil edit) dengan teks asli pada halaman PDF.
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

function boxBlur(a, w, h) {
  const out = new Float32Array(a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += a[yy * w + xx]; n++; }
    }
    out[y * w + x] = s / n;
  }
  return out;
}

/**
 * Render ulang string ASLI dengan font yang sedang dipakai pada ukuran asli, lalu bandingkan dengan piksel PDF.
 * @returns {{skipped?:string, widthRatio:number, weightRatio:number, iou:number}}
 */
export function measureFont({ canvas, vp, dpr, t, family }) {
  const o = t.orig;
  if (Math.abs(o.angle) > 0.02) return { skipped: 'teks diputar' };
  const sc = vp.scale * dpr, px = o.fs * sc;
  if (px < 7) return { skipped: 'teks terlalu kecil' };
  const [bx, by] = vp.convertToViewportPoint(o.x, o.y);
  const left = Math.floor(bx * dpr) - 3, top = Math.floor(by * dpr - o.ascent * px) - 3;
  const w = Math.ceil(o.w * sc) + 8, h = Math.ceil((o.ascent - o.descent) * px) + 6;
  if (left < 0 || top < 0 || left + w > canvas.width || top + h > canvas.height || w < 8) return { skipped: 'di luar halaman' };

  // piksel asli -> peta tinta 0..1
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(left, top, w, h).data;
  const bgL = lum(...t.bg), fgL = lum(...t.origColor || t.color);
  const denom = Math.max(40, Math.abs(fgL - bgL));
  const ref = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) ref[i] = Math.min(1, Math.abs(lum(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) - bgL) / denom);

  // kandidat: string asli dengan font terpilih, lebar disamakan agar yang dibandingkan hanya goresan & bentuk
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.font = `${px}px ${family}`;
  const cw = ctx.measureText(o.str).width;
  const widthRatio = cw / (o.w * sc);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#000'; ctx.textBaseline = 'alphabetic';
  ctx.save();
  ctx.translate(3 + (bx * dpr - Math.floor(bx * dpr)), by * dpr - top);
  ctx.scale(1 / widthRatio, 1);
  ctx.fillText(o.str, 0, 0);
  ctx.restore();
  const cd = ctx.getImageData(0, 0, w, h).data;
  const cand = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) cand[i] = 1 - cd[i * 4] / 255;

  let sr = 0, sc2 = 0;
  for (let i = 0; i < ref.length; i++) { sr += ref[i]; sc2 += cand[i]; }
  if (sr < 1) return { skipped: 'teks asli tidak terbaca' };
  const weightRatio = sc2 / sr;

  // kemiripan bentuk (IoU tinta), cari geser terbaik +-2 px
  const rb = boxBlur(ref, w, h), cb = boxBlur(cand, w, h);
  let best = 0;
  const R = Math.max(2, Math.min(8, Math.round(px / 12))); // huruf besar -> toleransi geser lebih lebar
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    let inter = 0, uni = 0;
    for (let y = Math.max(0, dy); y < Math.min(h, h + dy); y++) {
      for (let x = Math.max(0, dx); x < Math.min(w, w + dx); x++) {
        const a = rb[y * w + x], b = cb[(y - dy) * w + (x - dx)];
        inter += Math.min(a, b); uni += Math.max(a, b);
      }
    }
    if (uni) best = Math.max(best, inter / uni);
  }
  return { widthRatio, weightRatio, iou: best };
}
