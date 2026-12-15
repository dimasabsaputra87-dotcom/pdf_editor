// Deteksi font dari PDF dan pemetaan ke font yang bisa dipakai untuk edit.
import '@fontsource/arimo/latin-400.css';
import '@fontsource/arimo/latin-700.css';
import '@fontsource/arimo/latin-400-italic.css';
import '@fontsource/arimo/latin-700-italic.css';
import '@fontsource/tinos/latin-400.css';
import '@fontsource/tinos/latin-700.css';
import '@fontsource/tinos/latin-400-italic.css';
import '@fontsource/tinos/latin-700-italic.css';
import '@fontsource/cousine/latin-400.css';
import '@fontsource/cousine/latin-700.css';
import '@fontsource/cousine/latin-400-italic.css';
import '@fontsource/cousine/latin-700-italic.css';

export const FAMILIES = {
  sans: { label: 'Sans-serif (Helvetica / Arial)', css: "Arimo, Arial, Helvetica, sans-serif" },
  serif: { label: 'Serif (Times New Roman)', css: "Tinos, 'Times New Roman', Times, serif" },
  mono: { label: 'Monospace (Courier)', css: "Cousine, 'Courier New', Courier, monospace" },
};

// pdf-lib StandardFonts name
export function standardName(family, bold, italic) {
  if (family === 'serif') {
    return bold ? (italic ? 'Times-BoldItalic' : 'Times-Bold') : italic ? 'Times-Italic' : 'Times-Roman';
  }
  if (family === 'mono') {
    return bold ? (italic ? 'Courier-BoldOblique' : 'Courier-Bold') : italic ? 'Courier-Oblique' : 'Courier';
  }
  return bold ? (italic ? 'Helvetica-BoldOblique' : 'Helvetica-Bold') : italic ? 'Helvetica-Oblique' : 'Helvetica';
}

/** Hilangkan prefix subset "ABCDEF+" dan rapikan nama font. */
export function cleanFontName(raw) {
  if (!raw) return 'Tidak diketahui';
  return String(raw).replace(/^[A-Z]{6}\+/, '').replace(/^g_d\d+_f\d+$/, 'Font internal');
}

/**
 * Klasifikasi font dari nama asli + properti objek font pdf.js.
 * Mengembalikan { realName, family, bold, italic, label }.
 */
export function classifyFont(rawName, fontObj, styleFamily) {
  const realName = cleanFontName(rawName);
  const n = (realName + ' ' + (styleFamily || '')).toLowerCase();
  const has = (re) => re.test(n);
  let family = 'sans';
  const mono = fontObj?.isMonospace || has(/courier|mono|consolas|menlo|typewriter|lucida console|code/);
  const serif =
    fontObj?.isSerifFont ||
    has(/times|serif(?!.*sans)|georgia|garamond|minion|palatino|cambria|bookman|century|baskerville|didot|caslon|roman|tinos|charter/);
  if (mono) family = 'mono';
  else if (serif && !has(/sans|arial|helvetica|calibri|verdana|tahoma|segoe|roboto|arimo/)) family = 'serif';
  const bold = !!fontObj?.bold || has(/bold|black|heavy|semibold|demi|extrabold|-bd\b|,bd/);
  const italic = !!fontObj?.italic || has(/italic|oblique|-it\b|,it\b|slanted/);
  return { realName, family, bold, italic };
}

// Font kustom yang diunggah user: id -> { id, name, bytes, cssFamily }
export const customFonts = new Map();
let customSeq = 0;

export async function registerCustomFont(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = 'custom' + ++customSeq;
  const cssFamily = 'UserFont_' + id;
  const face = new FontFace(cssFamily, bytes.slice().buffer);
  await face.load();
  document.fonts.add(face);
  const name = file.name.replace(/\.(ttf|otf|woff2?)$/i, '');
  const f = { id, name, bytes, cssFamily };
  customFonts.set(id, f);
  return f;
}

/** CSS font-family / weight / style untuk preview sebuah pilihan font. */
export function cssFor(fontSel) {
  if (customFonts.has(fontSel.family)) {
    const f = customFonts.get(fontSel.family);
    return { family: `'${f.cssFamily}', Arimo, sans-serif`, weight: 400, style: 'normal' };
  }
  const fam = FAMILIES[fontSel.family] || FAMILIES.sans;
  return { family: fam.css, weight: fontSel.bold ? 700 : 400, style: fontSel.italic ? 'italic' : 'normal' };
}
