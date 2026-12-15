// Menulis hasil edit ke PDF asli memakai pdf-lib.
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { standardName, customFonts } from './fonts.js';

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

  async function getFont(sel) {
    const key = customFonts.has(sel.family) ? sel.family : standardName(sel.family, sel.bold, sel.italic);
    if (!fontCache.has(key)) {
      if (customFonts.has(sel.family)) {
        fontCache.set(key, await doc.embedFont(customFonts.get(sel.family).bytes, { subset: true }));
      } else {
        fontCache.set(key, await doc.embedFont(STD[key]));
      }
    }
    return fontCache.get(key);
  }
  async function getImage(key) {
    if (!imgCache.has(key)) {
      const a = assets.get(key);
      imgCache.set(key, a.mime === 'image/png' ? await doc.embedPng(a.bytes) : await doc.embedJpg(a.bytes));
    }
    return imgCache.get(key);
  }
  function safeText(font, str) {
    let set;
    try { set = new Set(font.getCharacterSet()); } catch { return str; }
    let out = '';
    for (const ch of str) {
      if (ch === '\n' || set.has(ch.codePointAt(0))) out += ch;
      else if (ch === ' ') out += ' ';
      else { out += '?'; warnings.add(ch); }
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
      const font = await getFont(t.font);
      const lines = safeText(font, t.str).split('\n');
      const lh = t.fs * 1.2;
      const ca = Math.cos(t.angle || 0), sa = Math.sin(t.angle || 0);
      lines.forEach((line, i) => {
        if (!line) return;
        const off = -i * lh;
        page.drawText(line, {
          x: t.x - sa * off, y: t.y + ca * off, size: t.fs, font,
          color: c01(t.color), rotate: degrees(((t.angle || 0) * 180) / Math.PI),
        });
      });
    };
    for (const t of P.texts) if (t.changed && !t.deleted && t.str.length) await drawLines(t);
    for (const a of P.added) if (a.type === 'text' && a.str.length) await drawLines(a);
  }

  const out = await doc.save();
  return { bytes: out, warnings: [...warnings] };
}
