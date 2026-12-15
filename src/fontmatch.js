// Pencocokan font secara visual: bandingkan rupa huruf font asli dengan kandidat di library.
import { LIB, loadFace, faceName, resolveLib } from './fonts.js';

const W = 900, H = 90, SIZE = 44, BASE = 62;

function render(fontCss, text, scaleX, blur = 1.2) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000'; ctx.textBaseline = 'alphabetic';
  ctx.font = `${SIZE}px ${fontCss}`;
  const w = ctx.measureText(text).width;
  if (blur) ctx.filter = `blur(${blur}px)`;
  ctx.save(); ctx.translate(10, BASE); ctx.scale(scaleX ? scaleX(w) : 1, 1); ctx.fillText(text, 0, 0); ctx.restore();
  return { w, data: ctx.getImageData(0, 0, W, H).data };
}

/** Perkiraan kemiringan huruf (derajat) dengan memiringkan balik gambar & mencari proyeksi kolom paling tajam. */
function estimateSlant(data) {
  let best = 0, bestV = -1;
  for (let ang = -4; ang <= 26; ang += 2) {
    const t = Math.tan((ang * Math.PI) / 180);
    const cols = new Float32Array(W + 120);
    for (let y = 0; y < H; y++) {
      const shift = Math.round((BASE - y) * t);
      for (let x = 0; x < W; x++) {
        const ink = 255 - data[(y * W + x) * 4];
        if (ink > 30) cols[x - shift + 60] += ink;
      }
    }
    let v = 0;
    for (const c of cols) v += c * c;
    if (v > bestV) { bestV = v; best = ang; }
  }
  return best;
}

function similarity(ref, cand) {
  let inter = 0, union = 0;
  for (let i = 0; i < cand.data.length; i += 4) {
    const a = 255 - ref.data[i], b = 255 - cand.data[i];
    inter += Math.min(a, b); union += Math.max(a, b);
  }
  const iou = union ? inter / union : 0;
  const widthGap = Math.abs(cand.w / ref.w - 1);
  return { iou, widthGap, score: iou - 1.2 * widthGap };
}

/**
 * @param origCss  nama font-family dari font asli yang sudah dimuat (FontFace)
 * @param text     contoh teks (huruf yang ada di font asli)
 * @returns {{id,bold,italic,score,iou}|null}
 */
export async function visualMatch(origCss, text, boldHint, italicHint) {
  text = [...text].slice(0, 36).join('');
  if (text.trim().length < 3) return null;
  const ref = render(`'${origCss}'`, text);
  if (ref.w < 10 || ref.w > W - 30) return null;
  const italic = italicHint || estimateSlant(render(`'${origCss}'`, text, null, 0).data) >= 8;

  async function test(f, bold) {
    const { lib, key } = resolveLib({ family: f.id, bold, italic });
    try { await loadFace(lib.id, key); } catch { return null; }
    const cand = render(`'${faceName(lib.id, key)}'`, text, (w) => ref.w / w);
    return { id: f.id, bold, italic, ...similarity(ref, { ...cand, w: cand.w }) };
  }
  const first = [];
  for (const f of LIB) { const r = await test(f, boldHint); if (r) first.push(r); }
  first.sort((a, b) => b.score - a.score);
  let best = first[0];
  // uji varian tebal/tidak tebal untuk 3 kandidat teratas
  for (const r of first.slice(0, 3)) {
    const alt = await test(LIB.find((f) => f.id === r.id), !boldHint);
    if (alt && alt.score > best.score + 0.02) best = alt;
  }
  return best || null;
}
