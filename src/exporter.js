// Menulis hasil edit ke PDF asli memakai pdf-lib.
import { PDFDocument, StandardFonts, rgb, degrees, CustomFontEmbedder, setCharacterSpacing } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { standardName, customFonts, origFonts, GENERIC, getLibBytes, resolveLib } from './fonts.js';

const STD = {
  'Helvetica': StandardFonts.Helvetica,
  'Helvetica-Bold': StandardFonts.HelveticaBold,
  'Helvetica-Oblique': StandardFonts.HelveticaOblique,
  'Helvetica-BoldOblique': StandardFonts.HelveticaBoldOblique,
  'Times-Roman': StandardFonts.TimesRoman,
  'Times-Bold': StandardFonts.TimesRomanBold,
  'Times-Italic': StandardFonts.TimesRomanItalic,
  'Times-BoldItalic': StandardFonts.TimesRomanBoldItalic,
  'Courier': StandardFonts.Courier,
  'Courier-Bold': StandardFonts.CourierBold,
  'Courier-Oblique': StandardFonts.CourierOblique,
  'Courier-BoldOblique': StandardFonts.CourierBoldOblique,
};

// Font OpenType-CFF: PDF mengharapkan stream CFF mentah (FontFile3/CIDFontType0C), bukan seluruh file OTF.
function extractCffTable(otf) {
  const dv = new DataView(otf.buffer, otf.byteOffset, otf.byteLength);
  const n = dv.getUint16(4);
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(otf[o], otf[o + 1], otf[o + 2], otf[o + 3]);
    if (tag === 'CFF ') return otf.slice(dv.getUint32(o + 8), dv.getUint32(o + 8) + dv.getUint32(o + 12));
  }
  return otf;
}
if (!CustomFontEmbedder.prototype.__cffPatched) {
  const orig = CustomFontEmbedder.prototype.serializeFont;
  const hasCff = (font) => !!(font?.cff || font?.directory?.tables?.['CFF ']);
  CustomFontEmbedder.prototype.isCFF = function () { return hasCff(this.font); };
  CustomFontEmbedder.prototype.serializeFont = async function () {
    const data = await orig.call(this);
    return hasCff(this.font) ? extractCffTable(data) : data;
  };
  CustomFontEmbedder.prototype.__cffPatched = true;
}

const c01 = (c) => rgb(c[0] / 255, c[1] / 255, c[2] / 255);

/**
 * @param bytes  Uint8Array PDF asli
 * @param pages  model halaman (lihat main.js)
 * @param assets Map key -> { bytes, mime }
 * @returns { bytes, warnings }
 */
export async function exportPdf(bytes, pages, assets) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  doc.registerFontkit(fontkit);
  const fontCache = new Map();
  const imgCache = new Map();
  const warnings = new Set();

  // Font tunggal (bukan 'orig'): standar PDF, library bawaan, atau unggahan
  async function getPlain(sel) {
    const generic = GENERIC[sel.family];
    if (generic) {
      const key = standardName(sel.family, sel.bold, sel.italic);
      if (!fontCache.has(key)) fontCache.set(key, await doc.embedFont(STD[key]));
      return fontCache.get(key);
    }
    if (customFonts.has(sel.family)) {
      const k = 'c:' + sel.family;
      if (!fontCache.has(k)) fontCache.set(k, await doc.embedFont(customFonts.get(sel.family).bytes, { subset: true }));
      return fontCache.get(k);
    }
    const { lib, key } = resolveLib(sel);
    const k = 'l:' + lib.id + key;
    if (!fontCache.has(k)) fontCache.set(k, await doc.embedFont(await getLibBytes(sel), { subset: true }));
    return fontCache.get(k);
  }
  /** Daftar font untuk sebuah teks: [utama, cadangan]. Utama 'orig' = font asli PDF yang ter-embed. */
  async function getFonts(t) {
    const fb = t.orig ? { family: t.orig.font.family, bold: t.orig.font.bold, italic: t.orig.font.italic } : { family: 'sans', bold: false, italic: false };
    if (t.font.family === 'orig' && t.orig && origFonts.get(t.orig.fontId)?.usable) {
      const rec = origFonts.get(t.orig.fontId);
      const k = 'o:' + rec.id;
      if (!fontCache.has(k)) fontCache.set(k, await doc.embedFont(rec.bytes, { subset: false }));
      return [fontCache.get(k), await getPlain(fb)];
    }
    return [await getPlain(t.font.family === 'orig' ? fb : t.font)];
  }
  async function getImage(key) {
    if (!imgCache.has(key)) {
      const a = assets.get(key);
      imgCache.set(key, a.mime === 'image/png' ? await doc.embedPng(a.bytes) : await doc.embedJpg(a.bytes));
    }
    return imgCache.get(key);
  }
  const hasGlyph = (font, ch) => {
    try { return font.getCharacterSet().includes(ch.codePointAt(0)); } catch { return true; }
  };
  /** Pecah teks menjadi potongan (font, teks); huruf yang tak ada di font utama jatuh ke cadangan. */
  function runs(fonts, str) {
    const out = [];
    for (const ch of str) {
      let f = fonts.find((x) => hasGlyph(x, ch));
      if (!f) { f = fonts[fonts.length - 1]; if (ch.trim()) warnings.add(ch); if (!hasGlyph(f, ch)) { out.push([f, '?']); continue; } }
      const last = out[out.length - 1];
      if (last && last[0] === f) last[1] += ch; else out.push([f, ch]);
    }
    return out;
  }
  // kotak miring dengan titik asal di baseline kiri
  function rotRect(page, x, y, angle, lx, ly, w, h, color) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    page.drawRectangle({
      x: x + ca * lx - sa * ly, y: y + sa * lx + ca * ly,
      width: w, height: h, rotate: degrees((angle * 180) / Math.PI),
      color, borderWidth: 0,
    });
  }

  for (let pi = 0; pi < pages.length; pi++) {
    const P = pages[pi];
    if (!P) continue;
    const page = doc.getPage(pi);

    // 1) tutup konten asli yang diubah / dihapus
    for (const t of P.texts) {
      if (!t.changed) continue;
      const o = t.orig, pad = 0.8;
      rotRect(page, o.x, o.y, o.angle, -pad, o.descent * o.fs - pad, o.w + pad * 2, (o.ascent - o.descent) * o.fs + pad * 2, c01(t.bg));
    }
    for (const im of P.images) {
      if (!im.changed) continue;
      page.drawRectangle({ x: im.orig.x - 1.5, y: im.orig.y - 1.5, width: im.orig.w + 3, height: im.orig.h + 3, color: c01(im.fill), borderWidth: 0 });
    }

    // 2) gambar baru / pengganti / dipindah
    for (const im of P.images) {
      if (im.changed && !im.deleted && im.asset) {
        const img = await getImage(im.asset);
        page.drawImage(img, { x: im.x, y: im.y, width: im.w, height: im.h });
      }
    }
    for (const a of P.added) {
      if (a.type === 'image') {
        const img = await getImage(a.asset);
        page.drawImage(img, { x: a.x, y: a.y, width: a.w, height: a.h });
      }
    }

    // 3) teks (diedit + baru)
    const drawLines = async (t) => {
      const fonts = await getFonts(t);
      const lines = t.str.replace(/\u00a0/g, ' ').split('\n');
      const lh = t.lh || ((t.orig?.ascent ?? 0.92) - (t.orig?.descent ?? -0.25)) * t.fs;
      const ca = Math.cos(t.angle || 0), sa = Math.sin(t.angle || 0);
      const rot = degrees(((t.angle || 0) * 180) / Math.PI);
      lines.forEach((line, i) => {
        if (!line) return;
        const off = -i * lh;
        let x = t.x - sa * off, y = t.y + ca * off;
        // jarak huruf (tracking, 1/1000 em) -> operator Tc (dalam pt); berlaku per huruf, seperti letter-spacing CSS
        const tc = ((t.tr || 0) / 1000) * t.fs;
        for (const [font, text] of runs(fonts, line)) {
          if (tc) page.pushOperators(setCharacterSpacing(tc));
          page.drawText(text, { x, y, size: t.fs, font, color: c01(t.color), rotate: rot });
          if (tc) page.pushOperators(setCharacterSpacing(0));
          const w = font.widthOfTextAtSize(text, t.fs) + tc * [...text].length;
          x += ca * w; y += sa * w;
        }
      });
    };
    for (const t of P.texts) if (t.changed && !t.deleted && t.str.length) await drawLines(t);
    for (const a of P.added) if (a.type === 'text' && a.str.length) await drawLines(a);
  }

  const out = await doc.save();
  return { bytes: out, warnings: [...warnings] };
}
