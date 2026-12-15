// Ekstraksi teks (dengan info font) dan gambar dari halaman PDF memakai pdf.js
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { matchFont } from './fonts.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const { OPS, Util } = pdfjs;

export async function loadPdf(bytes) {
  const task = pdfjs.getDocument({ data: bytes.slice(), fontExtraProperties: true });
  return task.promise;
}

function getFontObj(page, id) {
  try {
    if (page.commonObjs.has(id)) return page.commonObjs.get(id);
  } catch (_) { /* belum siap */ }
  return null;
}

/**
 * Ambil "baris teks" dari halaman. Potongan teks pdf.js yang berdampingan
 * (font, ukuran & baseline sama) digabung supaya satu kalimat = satu kotak edit.
 */
export async function extractText(page) {
  const [content, ops] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
  void ops; // memaksa font termuat ke commonObjs
  const raw = [];
  for (const it of content.items) {
    if (!it.str) continue;
    const [a, b, , , e, f] = it.transform;
    const fs = Math.hypot(a, b);
    if (!(fs > 0.5)) continue;
    const style = content.styles[it.fontName] || {};
    raw.push({
      str: it.str,
      x: e, y: f, w: it.width, h: it.height || fs,
      fs, angle: Math.atan2(b, a),
      fontId: it.fontName,
      styleFamily: style.fontFamily,
      ascent: style.ascent, descent: style.descent,
    });
  }

  // gabung potongan satu baris
  const merged = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (
      last && last.fontId === r.fontId &&
      Math.abs(last.fs - r.fs) < 0.2 &&
      Math.abs(last.angle - r.angle) < 0.01 &&
      Math.abs(perp(last, r)) < last.fs * 0.15
    ) {
      const along = (r.x - last.x) * Math.cos(last.angle) + (r.y - last.y) * Math.sin(last.angle);
      const gap = along - last.w;
      if (gap > -last.fs * 0.3 && gap < last.fs * 0.6) {
        const needSpace = gap > last.fs * 0.15 && !last.str.endsWith(' ') && !r.str.startsWith(' ');
        last.str += (needSpace ? ' ' : '') + r.str;
        last.w = Math.max(last.w, along + r.w);
        last.h = Math.max(last.h, r.h);
        continue;
      }
    }
    merged.push({ ...r });
  }

  const fontCache = new Map();
  const embedded = new Map();
  const items = merged
    .filter((m) => m.str.trim().length > 0)
    .map((m, i) => {
      if (!fontCache.has(m.fontId)) {
        const fo = getFontObj(page, m.fontId);
        fontCache.set(m.fontId, {
          obj: fo,
          cls: matchFont(fo?.name || fo?.loadedName, fo, m.styleFamily),
          type: fo?.type || fo?.subtype || '',
          bytes: fo?.data instanceof Uint8Array && fo.data.length ? fo.data : null,
        });
      }
      const fc = fontCache.get(m.fontId);
      if (fc.bytes) embedded.set(m.fontId, { id: m.fontId, bytes: fc.bytes, name: fc.cls.realName });
      const trimmedRight = m.str.replace(/\s+$/, '');
      return {
        id: `t${i}`,
        fontId: m.fontId,
        str: trimmedRight,
        x: m.x, y: m.y, w: m.w * (trimmedRight.length / m.str.length), h: m.h,
        fs: m.fs, angle: m.angle,
        ascent: clamp(m.ascent ?? 0.9, 0.8, 1.0) + 0.1,
        descent: clamp(m.descent ?? -0.2, -0.4, -0.15) - 0.08,
        font: { realName: fc.cls.realName, type: fc.type, embedded: !!fc.bytes, family: fc.cls.family, bold: fc.cls.bold, italic: fc.cls.italic, exact: fc.cls.exact, why: fc.cls.why },
      };
    });
  return { items, embedded: [...embedded.values()] };
}

function perp(a, b) {
  // jarak tegak lurus antar baseline
  return -(b.x - a.x) * Math.sin(a.angle) + (b.y - a.y) * Math.cos(a.angle);
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Cari kotak gambar (ruang koordinat PDF) dengan melacak CTM di operator list. */
export async function extractImages(page) {
  const list = await page.getOperatorList();
  const images = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const IMG = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat].filter((x) => x !== undefined));
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i];
    if (fn === OPS.save) stack.push(ctm.slice());
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = Util.transform(ctm, args);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm.slice());
      if (args && args[0]) ctm = Util.transform(ctm, args[0]);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (IMG.has(fn)) {
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => [
        ctm[0] * u + ctm[2] * v + ctm[4],
        ctm[1] * u + ctm[3] * v + ctm[5],
      ]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const x = Math.min(...xs), y = Math.min(...ys);
      const w = Math.max(...xs) - x, h = Math.max(...ys) - y;
      if (w > 2 && h > 2) images.push({ id: `i${images.length}`, x, y, w, h, objId: fn === OPS.paintImageXObject ? args[0] : null });
    }
  }
  return images;
}
