// Registri font: font asli PDF (ter-embed), library bawaan, font unggahan, dan pencocokan nama.
import fontkit from '@pdf-lib/fontkit';
import { LIB } from './fontlib.js';

export { LIB };
export const GENERIC = {
  sans: { lib: 'arimo', std: 'Helvetica', label: 'Helvetica / Arial (standar PDF)' },
  serif: { lib: 'tinos', std: 'Times', label: 'Times New Roman (standar PDF)' },
  mono: { lib: 'cousine', std: 'Courier', label: 'Courier (standar PDF)' },
};
const libById = new Map(LIB.map((f) => [f.id, f]));
export const libLabel = (id) => libById.get(id)?.label || id;

// pdf-lib StandardFonts name
export function standardName(family, bold, italic) {
  if (family === 'serif') return bold ? (italic ? 'Times-BoldItalic' : 'Times-Bold') : italic ? 'Times-Italic' : 'Times-Roman';
  if (family === 'mono') return bold ? (italic ? 'Courier-BoldOblique' : 'Courier-Bold') : italic ? 'Courier-Oblique' : 'Courier';
  return bold ? (italic ? 'Helvetica-BoldOblique' : 'Helvetica-Bold') : italic ? 'Helvetica-Oblique' : 'Helvetica';
}

/** Hilangkan prefix subset "ABCDEF+" dan sufiks hash pdf.js. */
export function cleanFontName(raw) {
  if (!raw) return 'Tidak diketahui';
  return String(raw).replace(/^[A-Z]{6}\+/, '').replace(/-\d{3,5}$/, '').replace(/^g_d\d+_f\d+$/, 'Font internal');
}

// ------------------------------------------------------------ pencocokan nama
/**
 * Kembalikan pilihan font pengganti terbaik berdasarkan nama font asli.
 * { family, bold, italic, exact, why }  — family: 'sans'|'serif'|'mono'|id library
 */
export function matchFont(rawName, fontObj, styleFamily) {
  const realName = cleanFontName(rawName);
  const n = (realName + ' ' + (styleFamily || '')).toLowerCase().replace(/[\s_]+/g, '');
  const has = (re) => re.test(n);
  const bold = !!fontObj?.bold || has(/bold|black|heavy|semibold|demi|extrabold|-bd\b|,bd/);
  const italic = !!fontObj?.italic || has(/italic|oblique|-it\b|,it\b|slanted/);
  let family = null, exact = false, why = '';
  for (const f of LIB) {
    if (f.match && f.match.test(n)) { family = f.id; exact = true; why = 'nama font cocok dengan ' + f.label; break; }
  }
  if (!family) {
    if (has(/arial|helvetica|liberationsans|arimo/)) { family = 'sans'; exact = true; why = 'Helvetica/Arial'; }
    else if (has(/timesnewroman|times|liberationserif|tinos/)) { family = 'serif'; exact = true; why = 'Times'; }
    else if (has(/courier|liberationmono|cousine/)) { family = 'mono'; exact = true; why = 'Courier'; }
  }
  if (!family) {
    const mono = fontObj?.isMonospace || has(/mono|consolas|menlo|typewriter|lucidaconsole|code/);
    const serif = fontObj?.isSerifFont || has(/serif(?!.*sans)|garamond|minion|palatino|palladio|pagella|bookantiqua|bookman|century|schoolbook|baskerville|didot|bodoni|caslon|roman|charter|georgia|sabon|bembo|utopia|plantin|janson|scala|warnock|perpetua|goudy|constantia|cambria|caladea|nimbus|lucidabright|stix|gentium|crimson|lora|merriweather|playfair|antiqua|serif/);
    family = mono ? 'mono' : serif && !has(/sans|verdana|tahoma|segoe|trebuchet/) ? 'serif' : 'sans';
    why = 'perkiraan dari bentuk font (' + (family === 'mono' ? 'monospace' : family === 'serif' ? 'serif' : 'sans-serif') + ')';
  }
  return { realName, family, bold, italic, exact, why };
}

// ------------------------------------------------------------ face library (preview)
const variantKey = (bold, italic) => (bold ? '700' : '400') + (italic ? 'i' : 'n');
export function resolveLib(sel) {
  const id = GENERIC[sel.family]?.lib || sel.family;
  const f = libById.get(id) || libById.get('arimo');
  let key = variantKey(sel.bold, sel.italic);
  if (!f.files[key]) key = f.files[variantKey(sel.bold, false)] ? variantKey(sel.bold, false) : '400n';
  return { lib: f, key };
}
export const faceName = (id, key) => `lib-${id}-${key}`;
const faces = new Map(); // name -> Promise
export function loadFace(id, key) {
  const name = faceName(id, key);
  if (!faces.has(name)) {
    const url = libById.get(id).files[key].woff2;
    const ff = new FontFace(name, `url(${url}) format('woff2')`);
    faces.set(name, ff.load().then(() => { document.fonts.add(ff); ff._ok = true; return ff; }));
    faces.get(name).then((f) => { f && (loadedFaces.add(name)); });
  }
  return faces.get(name);
}
const loadedFaces = new Set();
export const preloadGeneric = () => Promise.all(['arimo', 'tinos', 'cousine'].flatMap((id) => Object.keys(libById.get(id).files).map((k) => loadFace(id, k))));

// ------------------------------------------------------------ font asli PDF
/** fontId -> { id, name, bytes, css, fk, usable } */
export const origFonts = new Map();
export async function registerOrigFont(id, bytes, name) {
  if (origFonts.has(id)) return origFonts.get(id);
  const rec = { id, name, bytes, css: 'Orig_' + id, fk: null, usable: false };
  origFonts.set(id, rec);
  try {
    const fk = fontkit.create(bytes);
    rec.fk = fk;
    // outline TrueType (glyf) atau OpenType-CFF bisa ditanam ulang di PDF
    rec.usable = !!(fk.directory?.tables?.glyf || fk.directory?.tables?.['CFF ']);
    const face = new FontFace(rec.css, bytes.slice().buffer);
    await face.load();
    document.fonts.add(face);
    rec.loaded = true;
  } catch (e) {
    rec.usable = false;
  }
  return rec;
}
/** Fraksi huruf (selain spasi) pada str yang tersedia di font asli. */
export function origCoverage(id, str) {
  const rec = origFonts.get(id);
  if (!rec?.usable) return 0;
  const chars = [...str].filter((c) => c.trim());
  if (!chars.length) return 0;
  return chars.filter((c) => rec.fk.hasGlyphForCodePoint(c.codePointAt(0))).length / chars.length;
}

// ------------------------------------------------------------ font unggahan
export const customFonts = new Map();
let customSeq = 0;
export async function registerCustomFont(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = 'custom' + ++customSeq;
  const cssFamily = 'UserFont_' + id;
  const face = new FontFace(cssFamily, bytes.slice().buffer);
  await face.load();
  document.fonts.add(face);
  const f = { id, name: file.name.replace(/\.(ttf|otf|woff2?)$/i, ''), bytes, cssFamily };
  customFonts.set(id, f);
  return f;
}

/**
 * CSS untuk pratinjau. ctx = { origId, fb } (fb = pilihan font cadangan untuk huruf yang tak ada di font asli).
 * Mengembalikan { family, weight, style, ready, load() }.
 */
export function cssFor(sel, ctx = {}) {
  const need = [];
  const libFace = (s) => { const { lib, key } = resolveLib(s); need.push([lib.id, key]); return `'${faceName(lib.id, key)}'`; };
  let family;
  if (sel.family === 'orig' && ctx.origId && origFonts.has(ctx.origId)) {
    const fb = ctx.fb || { family: 'sans', bold: false, italic: false };
    family = `'${origFonts.get(ctx.origId).css}', ${libFace(fb)}`;
  } else if (customFonts.has(sel.family)) {
    family = `'${customFonts.get(sel.family).cssFamily}', ${libFace({ family: 'sans' })}`;
  } else {
    family = libFace(sel.family === 'orig' ? (ctx.fb || { family: 'sans' }) : sel);
  }
  const ready = need.every(([id, k]) => loadedFaces.has(faceName(id, k)));
  return {
    family: family + ', sans-serif', weight: 400, style: 'normal', ready,
    load: () => Promise.all(need.map(([id, k]) => loadFace(id, k))),
  };
}

/** Ambil byte woff library untuk ekspor PDF. */
const libBytes = new Map();
export async function getLibBytes(sel) {
  const { lib, key } = resolveLib(sel);
  const k = lib.id + key;
  if (!libBytes.has(k)) {
    const res = await fetch(lib.files[key].woff);
    libBytes.set(k, new Uint8Array(await res.arrayBuffer()));
  }
  return libBytes.get(k);
}
