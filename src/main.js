import './style.css';
import * as pdfjs from 'pdfjs-dist';
import { loadPdf, extractText, extractImages } from './extract.js';
import { exportPdf } from './exporter.js';
import { GENERIC, LIB, customFonts, registerCustomFont, cssFor, registerOrigFont, origFonts, origCoverage, preloadGeneric, libLabel } from './fonts.js';
import { sampleBox } from './sample.js';
import { visualMatch } from './fontmatch.js';
import { measureFont, findWordBreaks } from './compare.js';
import { SIM_THRESHOLD, buildComparisonImage, buildPrompt, claudeUrl } from './askclaude.js';

const { Util } = pdfjs;
const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const toHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const fromHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const r1 = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- state
const S = {
  name: 'dokumen.pdf', bytes: null, pdf: null,
  pages: [], scale: 1, sel: null, multi: [], report: null, mode: null,
  assets: new Map(), history: [], future: [], visible: new Map(), curPage: 0, seq: 0,
};
window.__S = S; // untuk debugging / test

const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
const status = (msg, kind) => { const s = $('#status'); s.textContent = msg || ''; s.className = kind || ''; };

// ---------------------------------------------------------------- history
function snapshot() {
  return JSON.stringify(S.pages.map((P) => P && ({
    texts: P.texts.map(({ orig, ...r }) => r),
    images: P.images.map(({ orig, objId, ...r }) => r),
    added: P.added,
  })));
}
function restore(str) {
  const data = JSON.parse(str);
  data.forEach((d, i) => {
    const P = S.pages[i];
    if (!P || !d) return;
    d.texts.forEach((r) => { const t = P.texts.find((x) => x.id === r.id); if (t) Object.assign(t, r); });
    d.images.forEach((r) => { const m = P.images.find((x) => x.id === r.id); if (m) Object.assign(m, r); });
    P.added = d.added;
  });
  S.sel = null; S.multi = [];
  S.pages.forEach((P, i) => P.ready && buildOverlay(i));
  renderPanel();
}
function pushHistory(snap = snapshot()) {
  S.history.push(snap);
  if (S.history.length > 100) S.history.shift();
  S.future = [];
  syncButtons();
}
function undo() {
  if (!S.history.length) return;
  S.future.push(snapshot());
  restore(S.history.pop());
  syncButtons();
}
function redo() {
  if (!S.future.length) return;
  S.history.push(snapshot());
  restore(S.future.pop());
  syncButtons();
}
function syncButtons() {
  const has = !!S.pdf;
  $('#btn-undo').disabled = !S.history.length;
  $('#btn-redo').disabled = !S.future.length;
  for (const id of ['#btn-save', '#btn-check', '#btn-add-text', '#btn-add-image', '#zoom-in', '#zoom-out']) $(id).disabled = !has;
  $('#zoom-label').textContent = Math.round(S.scale * 100) + '%';
}

// ---------------------------------------------------------------- baseline metrik
const blCache = new Map();
function baselineRatio(css, lhR) {
  const key = `${css.family}|${css.weight}|${css.style}|${lhR}`;
  if (css.ready && blCache.has(key)) return blCache.get(key);
  const p = el('div');
  p.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-size:100px;line-height:${lhR * 100}px;font-family:${css.family};font-weight:${css.weight};font-style:${css.style}`;
  p.innerHTML = 'Hxg<span style="display:inline-block;width:0;height:0"></span>';
  document.body.appendChild(p);
  const r = (p.lastChild.getBoundingClientRect().bottom - p.getBoundingClientRect().top) / 100;
  p.remove();
  if (css.ready) blCache.set(key, r);
  return r;
}

// ---------------------------------------------------------------- buka PDF
async function openPdf(file) {
  try {
    status('Membuka PDF…');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdf = await loadPdf(bytes);
    S.name = file.name; S.bytes = bytes; S.pdf = pdf;
    S.history = []; S.future = []; S.sel = null; S.assets.clear();
    S.pages = Array.from({ length: pdf.numPages }, () => null);
    const first = await pdf.getPage(1);
    const v = first.getViewport({ scale: 1 });
    const avail = $('#viewer').clientWidth - 48;
    S.scale = Math.max(0.5, Math.min(1.6, avail / v.width));
    $('#empty').style.display = 'none';
    await buildPages();
    syncButtons();
    renderPanel();
    status(`${pdf.numPages} halaman dimuat`, 'ok');
  } catch (e) {
    console.error(e);
    status('Gagal membuka PDF: ' + e.message, 'err');
  }
}

let observer;
async function buildPages() {
  const host = $('#pages');
  host.innerHTML = '';
  observer?.disconnect();
  observer = new IntersectionObserver((entries) => {
    for (const en of entries) {
      const pi = +en.target.dataset.pi;
      S.visible.set(pi, en.intersectionRatio);
      if (en.isIntersecting) ensurePage(pi);
    }
    let best = 0, bv = -1;
    S.visible.forEach((v, k) => { if (v > bv) { bv = v; best = k; } });
    S.curPage = best;
  }, { root: $('#viewer'), rootMargin: '400px 0px', threshold: [0, 0.25, 0.5, 0.75, 1] });

  for (let i = 0; i < S.pdf.numPages; i++) {
    const old = S.pages[i];
    const pdfPage = old?.pdfPage || (await S.pdf.getPage(i + 1));
    const vp = pdfPage.getViewport({ scale: S.scale });
    const P = old || { pdfPage, texts: [], images: [], added: [], extracted: false };
    Object.assign(P, { vp, ready: false, nodes: new Map() });
    S.pages[i] = P;
    const pageEl = el('div', 'page');
    pageEl.dataset.pi = i;
    pageEl.style.width = vp.width + 'px';
    pageEl.style.height = vp.height + 'px';
    const canvas = el('canvas');
    const overlay = el('div', 'overlay');
    pageEl.append(canvas, overlay, el('div', 'pageno', `Hal ${i + 1}`));
    host.appendChild(pageEl);
    P.dom = { page: pageEl, canvas, overlay };
    overlay.addEventListener('pointerdown', (e) => {
      if (e.target !== overlay) return;
      if (S.mode === 'text') { e.preventDefault(); placeText(i, e); return; }
      startMarquee(e, i);
    });
    observer.observe(pageEl);
  }
}

/**
 * Teks ber-letter-spacing (Tc) di PDF diekstrak pdf.js sebagai "P R A I S E": tiap huruf dipisah spasi.
 * Kenali pola itu, buang spasi sisipan, dan hitung jarak huruf (tracking, 1/1000 em) dari lebar item asli,
 * sehingga teks bisa diedit sebagai "PRAISE" dengan jarak huruf yang sama seperti aslinya.
 */
function detectTracking(o, P, d) {
  const parts = o.str.split(/ {2,}/).map((w) => w.split(' '));
  const toks = parts.flat();
  if (toks.length < 3 || toks.filter((x) => [...x].length === 1).length < toks.length * 0.7) return;
  const rec = origFonts.get(o.fontId);
  if (!rec?.fk) return;
  let str2 = parts.map((w) => w.join('')).join(' ');
  let starts = null;
  if (parts.length === 1) {
    // spasi antar kata tidak ikut terekstrak: pulihkan dari celah di halaman
    try {
      const r = findWordBreaks({ canvas: P.dom.canvas, vp: P.vp, dpr: d, o, letters: [...str2].length });
      if (r) { starts = r.starts; if (r.breaks.length) str2 = [...str2].map((c, i) => (r.breaks.includes(i) ? c + ' ' : c)).join(''); }
    } catch (_) { /* biarkan tanpa spasi */ }
  }
  const chars = [...str2];
  if (chars.some((c) => c.trim() && !rec.fk.hasGlyphForCodePoint(c.codePointAt(0)))) return;
  let natural;
  try { natural = (rec.fk.layout(str2).advanceWidth / rec.fk.unitsPerEm) * o.fs; } catch (_) { return; }
  let tr = Math.round((((o.w - natural) / chars.length) / o.fs) * 1000);   // perkiraan kasar dari lebar item
  if (starts) {
    // pencocokan posisi tiap huruf: awal_i = (jumlah advance sebelumnya + lsb_i) + i*Tc  ->  kuadrat terkecil untuk Tc
    try {
      const lay = rec.fk.layout(str2), upm = rec.fk.unitsPerEm;
      if (lay.glyphs.length === chars.length) {
        let adv = 0, k = 0;
        const pts = [];                                   // (indeks karakter, selisih posisi terhadap tanpa Tc)
        lay.glyphs.forEach((g, i) => {
          if (chars[i].trim()) pts.push([i, starts[k++] - ((adv + (g.bbox?.minX || 0)) / upm) * o.fs]);
          adv += g.advanceWidth;
        });
        // regresi per kata (intersep bebas per kata: lebar spasi di font hasil perbaikan pdf.js bisa meleset)
        const words = []; let cur = [];
        pts.forEach((q) => { if (cur.length && q[0] - cur[cur.length - 1][0] > 1) { words.push(cur); cur = []; } cur.push(q); });
        if (cur.length) words.push(cur);
        let num = 0, den = 0;
        for (const w of words) {
          const mi = w.reduce((x, q) => x + q[0], 0) / w.length, mr = w.reduce((x, q) => x + q[1], 0) / w.length;
          for (const q of w) { num += (q[0] - mi) * (q[1] - mr); den += (q[0] - mi) ** 2; }
        }
        if (den) {
          tr = Math.round((num / den / o.fs) * 1000);
          // galat sisa dalam kata (pt): kecil = model font + jarak huruf menjelaskan posisi huruf asli dengan baik
          const slope = num / den; let ss = 0, cnt = 0;
          for (const w of words) {
            const mi = w.reduce((x, q) => x + q[0], 0) / w.length, mr = w.reduce((x, q) => x + q[1], 0) / w.length;
            for (const q of w) { ss += (q[1] - mr - slope * (q[0] - mi)) ** 2; cnt++; }
          }
          o.trFit = Math.sqrt(ss / Math.max(1, cnt)) / o.fs;   // dalam em
        }
      }
    } catch (_) { /* pakai perkiraan lebar */ }
  }
  if (tr < 15 || tr > 800) return;
  o.strRaw = o.str; o.str = str2; o.tr = tr;
}

async function ensurePage(pi) {
  const P = S.pages[pi];
  if (!P || P.ready || P.busy) return;
  P.busy = true;
  try {
    const d = dpr();
    const vp = P.pdfPage.getViewport({ scale: S.scale * d });
    const c = P.dom.canvas;
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    c.style.width = P.vp.width + 'px'; c.style.height = P.vp.height + 'px';
    const task = P.pdfPage.render({ canvasContext: c.getContext('2d', { willReadFrequently: true }), viewport: vp });
    const ext = P.extracted ? null : Promise.all([extractText(P.pdfPage), extractImages(P.pdfPage)]);
    await task.promise;
    if (ext) {
      const [{ items: texts, embedded }, images] = await ext;
      await Promise.all(embedded.map((f) => registerOrigFont(f.id, f.bytes, f.name)));
      await preloadGeneric();
      await matchUnknownFonts(texts);
      texts.forEach((o) => detectTracking(o, P, d));
      P.texts = texts.map((o) => {
        // pakai font asli PDF bila hampir semua hurufnya tersedia; jika tidak, font pengganti terbaik
        const useOrig = origCoverage(o.fontId, o.str) >= 0.9;
        const def = useOrig ? { family: 'orig', bold: false, italic: false } : { family: o.font.family, bold: o.font.bold, italic: o.font.italic };
        return {
          id: o.id, orig: o, str: o.str, x: o.x, y: o.y, fs: o.fs, angle: o.angle,
          font: { ...def }, defFont: def, lh: null, tr: o.tr || 0, mixed: null, origColor: null,
          color: [0, 0, 0], bg: [255, 255, 255], sampled: false, changed: false, deleted: false,
        };
      });
      P.images = images.map((o) => ({
        id: o.id, orig: o, objId: o.objId, x: o.x, y: o.y, w: o.w, h: o.h,
        asset: null, fill: [255, 255, 255], sampled: false, changed: false, deleted: false,
      }));
      P.extracted = true;
    }
    P.ready = true;
    buildOverlay(pi);
    renderPanel();
  } catch (e) {
    console.error(e);
  } finally { P.busy = false; }
}

// Font yang namanya tidak dikenal: cocokkan rupa hurufnya dengan library (sekali per font).
const visualCache = new Map();
async function matchUnknownFonts(texts) {
  const byFont = new Map();
  for (const o of texts) {
    if (o.font.exact || !origFonts.get(o.fontId)?.loaded) continue;
    if (!byFont.has(o.fontId)) byFont.set(o.fontId, []);
    byFont.get(o.fontId).push(o);
  }
  for (const [id, list] of byFont) {
    if (!visualCache.has(id)) {
      const sample = list.map((x) => x.str).sort((a, b) => b.length - a.length)[0];
      visualCache.set(id, await visualMatch(origFonts.get(id).css, sample, list[0].font.bold, list[0].font.italic).catch(() => null));
    }
    const m = visualCache.get(id);
    if (m && m.iou > 0.3) {
      for (const o of list) { o.font.family = m.id; o.font.bold = m.bold; o.font.italic = m.italic; o.font.why = `dicocokkan secara visual (kemiripan ${Math.round(m.iou * 100)}%)`; }
    }
  }
}

// ---------------------------------------------------------------- overlay
function buildOverlay(pi) {
  const P = S.pages[pi];
  P.dom.overlay.innerHTML = '';
  P.nodes.clear();
  for (const m of P.images) mountImage(pi, m);
  for (const t of P.texts) mountText(pi, t, 'text');
  for (const a of P.added) a.type === 'text' ? mountText(pi, a, 'added') : mountAdded(pi, a);
  if (S.sel && S.sel.pi === pi) markSelected();
  if (S.report) decorateReport();
}

function pdfPoint(P, ev) {
  const r = P.dom.page.getBoundingClientRect();
  return P.vp.convertToPdfPoint(ev.clientX - r.left, ev.clientY - r.top);
}

// ---- teks (asli & baru)
function mountText(pi, t, kind) {
  const P = S.pages[pi];
  const cover = t.orig ? el('div', 'cover') : null;
  const node = el('div', 'txt' + (kind === 'added' ? ' added' : ''));
  node.dataset.key = `${kind}:${t.id}`;
  node.spellcheck = false;
  const mv = el('div', 'mv', '✥'); mv.title = 'Geser'; mv.contentEditable = 'false';
  node.append(document.createTextNode(t.str), mv);
  if (cover) P.dom.overlay.appendChild(cover);
  P.dom.overlay.appendChild(node);
  P.nodes.set(`${kind}:${t.id}`, { node, cover, kind });
  applyText(pi, t, kind);

  node.addEventListener('pointerdown', (e) => {
    if (S.mode === 'text') return;
    if (e.target === mv) return;
    e.stopPropagation();
    if (e.shiftKey || e.ctrlKey || e.metaKey) { e.preventDefault(); toggleSelect({ pi, kind, id: t.id }); return; }
    if (S.multi.some((m) => m.id === t.id && m.kind === kind)) return; // tetap dalam seleksi jamak
    select({ pi, kind, id: t.id });
  });
  node.addEventListener('dblclick', (e) => {
    if (e.target === mv || S.mode === 'text') return;
    beginEdit(pi, t, kind, e);
  });
  node.addEventListener('focus', () => updateToolbar());
  node.addEventListener('beforeinput', () => {
    if (!node._snap) node._snap = snapshot();
  });
  node.addEventListener('input', () => {
    if (node._snap) { pushHistory(node._snap); node._snap = null; }
    t.str = readText(node);
    t.changed = true;
    applyText(pi, t, kind, true);
  });
  node.addEventListener('blur', () => {
    node._snap = null;
    node.contentEditable = 'false';
    if (!t.changed && kind === 'text') applyText(pi, t, kind);
    if (kind === 'added' && !t.str.trim()) removeAdded(pi, t.id);
    renderPanel(true);
    updateToolbar();
  });
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') node.blur();
  });
  node.addEventListener('paste', (e) => {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
  mv.addEventListener('pointerdown', (e) => startDrag(e, pi, t, kind));
}

const readText = (node) => {
  let s = '';
  for (const n of node.childNodes) if (n.nodeType === 3) s += n.nodeValue;
  else if (n.nodeName === 'BR') s += '\n';
  else if (n.nodeType === 1 && !n.classList.contains('mv')) s += (s && !s.endsWith('\n') ? '\n' : '') + n.textContent;
  return s.replace(/ /g, ' ');
};

function setNodeText(node, str) {
  for (const n of [...node.childNodes]) if (!(n.nodeType === 1 && n.classList.contains('mv'))) n.remove();
  node.insertBefore(document.createTextNode(str), node.firstChild);
}

const fbOf = (t) => t.orig && { family: t.orig.font.family, bold: t.orig.font.bold, italic: t.orig.font.italic };
const fontCss = (t) => cssFor(t.font, { origId: t.orig?.fontId, fb: fbOf(t) });

function applyText(pi, t, kind, typing = false) {
  const P = S.pages[pi];
  const rec = P.nodes.get(`${kind}:${t.id}`);
  if (!rec) return;
  const { node, cover } = rec;
  const ca = Math.cos(t.angle || 0), sa = Math.sin(t.angle || 0);
  const m = Util.transform(P.vp.transform, [ca * t.fs, sa * t.fs, -sa * t.fs, ca * t.fs, t.x, t.y]);
  const px = Math.hypot(m[0], m[1]);
  const ang = Math.atan2(m[1], m[0]);
  const A = t.orig ? t.orig.ascent : 0.92, D = t.orig ? t.orig.descent : -0.25;
  const lhR = t.lh ? t.lh / t.fs : A - D;
  const H = lhR * px;
  const css = fontCss(t);
  if (!css.ready && !t._loading) { t._loading = true; css.load().then(() => { t._loading = false; applyText(pi, t, kind); }); }
  const bo = baselineRatio(css, lhR) * px;
  const editing = document.activeElement === node;
  const visible = t.changed || editing || kind === 'added';

  Object.assign(node.style, {
    fontFamily: css.family, fontWeight: css.weight, fontStyle: css.style,
    fontSize: px + 'px', lineHeight: H + 'px', minHeight: H + 'px', letterSpacing: t.tr ? (t.tr / 1000) * px + 'px' : 'normal',
    minWidth: t.orig && !t.changed ? t.orig.w * P.vp.scale + 'px' : '4px',
    transform: `translate(${m[4]}px, ${m[5] - bo}px) rotate(${ang}rad)`,
    color: visible ? toHex(t.color) : 'transparent',
    display: t.deleted ? 'none' : '',
  });
  if (!typing && readText(node) !== t.str) setNodeText(node, t.str);

  if (cover) {
    const o = t.orig;
    const om = Util.transform(P.vp.transform, [Math.cos(o.angle) * o.fs, Math.sin(o.angle) * o.fs, -Math.sin(o.angle) * o.fs, Math.cos(o.angle) * o.fs, o.x, o.y]);
    const opx = Math.hypot(om[0], om[1]), oang = Math.atan2(om[1], om[0]);
    const pad = 1;
    Object.assign(cover.style, {
      width: o.w * P.vp.scale + pad * 2 + 'px', height: (o.ascent - o.descent) * opx + pad * 2 + 'px',
      transform: `translate(${om[4]}px, ${om[5]}px) rotate(${oang}rad) translate(${-pad}px, ${-o.ascent * opx - pad}px)`,
      background: toHex(t.bg),
      display: t.changed || editing ? 'block' : 'none',
    });
  }
}

function beginEdit(pi, t, kind, ev, range) {
  const rec = S.pages[pi].nodes.get(`${kind}:${t.id}`);
  if (!rec || t.deleted) return;
  const node = rec.node;
  if (document.activeElement === node) return;
  ensureSampled(pi, t);
  node.contentEditable = 'plaintext-only';
  if (node.contentEditable !== 'plaintext-only') node.contentEditable = 'true';
  applyText(pi, t, kind);
  node.focus({ preventScroll: true });
  try {
    const sel = getSelection();
    const tn = node.firstChild;
    if (range && tn?.nodeType === 3) {
      // pertahankan bagian yang tadi dipilih; mengetik akan menggantinya
      const r = document.createRange();
      r.setStart(tn, Math.min(range.start, tn.length)); r.setEnd(tn, Math.min(range.end, tn.length));
      sel.removeAllRanges(); sel.addRange(r);
    } else if (ev) {
      // letakkan kursor pada titik klik
      let r;
      if (document.caretPositionFromPoint) {
        const p = document.caretPositionFromPoint(ev.clientX, ev.clientY);
        if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); }
      } else if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(ev.clientX, ev.clientY);
      if (r) { sel.removeAllRanges(); sel.addRange(r); }
    } else if (tn?.nodeType === 3) {
      const r = document.createRange(); r.setStart(tn, tn.length); r.collapse(true);
      sel.removeAllRanges(); sel.addRange(r);
    }
  } catch (_) { /* abaikan */ }
  S.textSel = null;
  updateToolbar();
}

function ensureSampled(pi, t) {
  if (t.sampled || !t.orig) return;
  const P = S.pages[pi], o = t.orig, d = dpr();
  const corners = [
    [0, o.descent * o.fs], [o.w, o.descent * o.fs], [0, o.ascent * o.fs], [o.w, o.ascent * o.fs],
  ].map(([lx, ly]) => P.vp.convertToViewportPoint(
    o.x + Math.cos(o.angle) * lx - Math.sin(o.angle) * ly,
    o.y + Math.sin(o.angle) * lx + Math.cos(o.angle) * ly));
  const xs = corners.map((c) => c[0] * d), ys = corners.map((c) => c[1] * d);
  const res = sampleBox(P.dom.canvas, Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (res) { t.bg = res.bg; t.color = res.fg; t.origColor = res.fg.slice(); }
  t.sampled = true;
}

// ---- gambar
function mountImage(pi, im) {
  const P = S.pages[pi];
  const cover = el('div', 'cover');
  const node = el('div', 'imgbox');
  node.dataset.key = `image:${im.id}`;
  P.dom.overlay.append(cover, node);
  P.nodes.set(`image:${im.id}`, { node, cover, kind: 'image' });
  applyImage(pi, im, 'image');
  attachImageEvents(pi, im, 'image', node);
}
function mountAdded(pi, a) {
  const P = S.pages[pi];
  const node = el('div', 'imgbox added');
  P.dom.overlay.append(node);
  P.nodes.set(`added:${a.id}`, { node, kind: 'added' });
  applyImage(pi, a, 'added');
  attachImageEvents(pi, a, 'added', node);
}
function applyImage(pi, im, kind) {
  const P = S.pages[pi];
  const { node, cover } = P.nodes.get(`${kind}:${im.id}`);
  const [x1, y1] = P.vp.convertToViewportPoint(im.x, im.y);
  const [x2, y2] = P.vp.convertToViewportPoint(im.x + im.w, im.y + im.h);
  const l = Math.min(x1, x2), t = Math.min(y1, y2);
  Object.assign(node.style, { left: l + 'px', top: t + 'px', width: Math.abs(x2 - x1) + 'px', height: Math.abs(y2 - y1) + 'px' });
  const showImg = kind === 'added' || (im.changed && !im.deleted && im.asset);
  node.style.display = im.deleted ? 'none' : '';
  let img = node.querySelector('img');
  if (showImg && im.asset) {
    if (!img) { img = el('img'); img.draggable = false; node.prepend(img); }
    const url = S.assets.get(im.asset)?.url;
    if (img.src !== url) img.src = url;
  } else if (img) img.remove();
  if (cover) {
    const o = im.orig;
    const [a1, b1] = P.vp.convertToViewportPoint(o.x, o.y);
    const [a2, b2] = P.vp.convertToViewportPoint(o.x + o.w, o.y + o.h);
    Object.assign(cover.style, {
      left: Math.min(a1, a2) - 1 + 'px', top: Math.min(b1, b2) - 1 + 'px',
      width: Math.abs(a2 - a1) + 2 + 'px', height: Math.abs(b2 - b1) + 2 + 'px',
      background: toHex(im.fill), display: im.changed ? 'block' : 'none',
    });
  }
  node.querySelectorAll('.hnd').forEach((h) => h.remove());
  if (S.sel && S.sel.pi === pi && S.sel.kind === kind && S.sel.id === im.id) addHandles(pi, im, kind, node);
}
function attachImageEvents(pi, im, kind, node) {
  node.addEventListener('pointerdown', async (e) => {
    if (S.mode === 'text' || e.target.classList.contains('hnd')) return;
    e.stopPropagation();
    select({ pi, kind, id: im.id });
    await ensureAsset(pi, im, kind);
    startImageDrag(e, pi, im, kind, 'move');
  });
}
function addHandles(pi, im, kind, node) {
  for (const pos of ['nw', 'ne', 'sw', 'se']) {
    const h = el('div', 'hnd ' + pos);
    h.addEventListener('pointerdown', async (e) => {
      e.stopPropagation();
      await ensureAsset(pi, im, kind);
      startImageDrag(e, pi, im, kind, pos);
    });
    node.appendChild(h);
  }
}

async function ensureAsset(pi, im, kind) {
  if (im.asset || kind !== 'image') return;
  const P = S.pages[pi];
  const sampled = sampleRing(P, im);
  if (sampled) im.fill = sampled;
  im.sampled = true;
  let blob = null;
  try { blob = await imageBlobFromPdf(P, im); } catch (e) { console.warn('objs gagal, pakai crop', e); }
  if (!blob) blob = await cropBlob(P, im);
  addAsset(blob, 'image/png').then((key) => { im.asset = key; });
}
function sampleRing(P, im) {
  const d = dpr();
  const [x1, y1] = P.vp.convertToViewportPoint(im.orig.x, im.orig.y);
  const [x2, y2] = P.vp.convertToViewportPoint(im.orig.x + im.orig.w, im.orig.y + im.orig.h);
  const x = Math.min(x1, x2) * d, y = Math.min(y1, y2) * d, w = Math.abs(x2 - x1) * d, h = Math.abs(y2 - y1) * d;
  return sampleBox(P.dom.canvas, x - 4, y - 4, w + 8, h + 8, { ring: 4 })?.bg || null;
}
async function imageBlobFromPdf(P, im) {
  if (!im.objId) return null;
  const obj = await new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('timeout')), 2000);
    P.pdfPage.objs.get(im.objId, (o) => { clearTimeout(to); res(o); });
  });
  if (!obj) return null;
  const c = document.createElement('canvas');
  c.width = obj.width; c.height = obj.height;
  const ctx = c.getContext('2d');
  if (obj.bitmap) ctx.drawImage(obj.bitmap, 0, 0);
  else if (obj.data && (obj.kind === 2 || obj.kind === 3)) {
    const id = ctx.createImageData(obj.width, obj.height);
    if (obj.kind === 3) id.data.set(obj.data);
    else for (let i = 0, j = 0; i < obj.data.length; i += 3, j += 4) { id.data[j] = obj.data[i]; id.data[j + 1] = obj.data[i + 1]; id.data[j + 2] = obj.data[i + 2]; id.data[j + 3] = 255; }
    ctx.putImageData(id, 0, 0);
  } else return null;
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
async function cropBlob(P, im) {
  const sc = 3;
  const vp = P.pdfPage.getViewport({ scale: sc });
  const c = document.createElement('canvas');
  c.width = vp.width; c.height = vp.height;
  await P.pdfPage.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  const [x1, y1] = vp.convertToViewportPoint(im.orig.x, im.orig.y);
  const [x2, y2] = vp.convertToViewportPoint(im.orig.x + im.orig.w, im.orig.y + im.orig.h);
  const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
  const o = document.createElement('canvas');
  o.width = Math.max(1, Math.round(w)); o.height = Math.max(1, Math.round(h));
  o.getContext('2d').drawImage(c, x, y, w, h, 0, 0, o.width, o.height);
  return new Promise((r) => o.toBlob(r, 'image/png'));
}
async function addAsset(blob, mime) {
  const key = 'a' + ++S.seq;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  S.assets.set(key, { bytes, mime, url: URL.createObjectURL(new Blob([bytes], { type: mime })) });
  return key;
}

// ---------------------------------------------------------------- drag
function startDrag(e, pi, t, kind) {
  e.preventDefault(); e.stopPropagation();
  select({ pi, kind, id: t.id });
  const P = S.pages[pi];
  ensureSampled(pi, t);
  const snap = snapshot();
  const start = pdfPoint(P, e);
  const ox = t.x, oy = t.y;
  let moved = false;
  const mm = (ev) => {
    const p = pdfPoint(P, ev);
    t.x = ox + (p[0] - start[0]); t.y = oy + (p[1] - start[1]);
    if (!moved) { moved = true; t.changed = true; }
    applyText(pi, t, kind); updateToolbar();
  };
  const up = () => {
    removeEventListener('pointermove', mm); removeEventListener('pointerup', up);
    if (moved) pushHistory(snap);
    renderPanel(true);
  };
  addEventListener('pointermove', mm); addEventListener('pointerup', up);
}

function startImageDrag(e, pi, im, kind, mode) {
  e.preventDefault();
  const P = S.pages[pi];
  const snap = snapshot();
  const start = pdfPoint(P, e);
  const o = { x: im.x, y: im.y, w: im.w, h: im.h };
  const ratio = o.w / o.h;
  let moved = false;
  const mm = (ev) => {
    const p = pdfPoint(P, ev);
    const dx = p[0] - start[0], dy = p[1] - start[1];
    if (Math.abs(dx) + Math.abs(dy) < 0.5 && !moved) return;
    moved = true;
    if (kind === 'image') im.changed = true;
    if (mode === 'move') { im.x = o.x + dx; im.y = o.y + dy; }
    else {
      let x = o.x, y = o.y, w = o.w, h = o.h;
      const east = mode.includes('e'), north = mode.includes('n');
      w = Math.max(8, o.w + (east ? dx : -dx));
      h = ev.shiftKey ? Math.max(8, o.h + (north ? dy : -dy)) : w / ratio;
      if (!east) x = o.x + o.w - w;
      if (!north) y = o.y + o.h - h;
      Object.assign(im, { x, y, w, h });
    }
    applyImage(pi, im, kind); updateToolbar();
  };
  const up = () => {
    removeEventListener('pointermove', mm); removeEventListener('pointerup', up);
    if (moved) pushHistory(snap);
    renderPanel(true);
  };
  addEventListener('pointermove', mm); addEventListener('pointerup', up);
}

// ---------------------------------------------------------------- seleksi
function select(sel) {
  S.multi = [];
  if (!sel || !S.sel || sel.id !== S.sel.id || sel.kind !== S.sel.kind || sel.pi !== S.sel.pi) S.textSel = null;
  S.sel = sel;
  markSelected();
  renderPanel();
}


// ---------------------------------------------------------------- seleksi jamak & gabung
const findItem = (m) => {
  const P = S.pages[m.pi];
  return m.kind === 'text' ? P.texts.find((t) => t.id === m.id) : P.added.find((t) => t.id === m.id);
};
function applySelection(list) {
  document.activeElement?.blur?.();
  if (list.length >= 2) { S.multi = list; S.sel = null; }
  else { S.multi = []; S.sel = list[0] || null; }
  S.textSel = null;
  markSelected();
  renderPanel();
}
function toggleSelect(sel) {
  let cur = S.multi.length ? S.multi.slice() : S.sel && S.sel.kind !== 'image' ? [S.sel] : [];
  if (cur.length && cur[0].pi !== sel.pi) cur = [];
  const i = cur.findIndex((m) => m.id === sel.id && m.kind === sel.kind);
  if (i >= 0) cur.splice(i, 1); else cur.push(sel);
  applySelection(cur);
}
function startMarquee(e, pi) {
  e.preventDefault();
  document.activeElement?.blur?.();
  const P = S.pages[pi];
  const ov = P.dom.overlay, or = ov.getBoundingClientRect();
  const x0 = e.clientX, y0 = e.clientY;
  const add = e.shiftKey || e.ctrlKey || e.metaKey;
  let box = null, moved = false, rect = null;
  const mm = (ev) => {
    if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
    moved = true;
    if (!box) { box = el('div', 'marquee'); ov.appendChild(box); }
    rect = { l: Math.min(x0, ev.clientX), t: Math.min(y0, ev.clientY), r: Math.max(x0, ev.clientX), b: Math.max(y0, ev.clientY) };
    Object.assign(box.style, { left: rect.l - or.left + 'px', top: rect.t - or.top + 'px', width: rect.r - rect.l + 'px', height: rect.b - rect.t + 'px' });
  };
  const up = () => {
    removeEventListener('pointermove', mm); removeEventListener('pointerup', up);
    box?.remove();
    if (!moved) { if (!add) select(null); return; }
    const hits = [];
    for (const [key, rec] of P.nodes) {
      if (!rec.node.classList.contains('txt') || rec.node.style.display === 'none') continue;
      const n = rec.node.getBoundingClientRect();
      if (n.right >= rect.l && n.left <= rect.r && n.bottom >= rect.t && n.top <= rect.b) hits.push({ pi, kind: rec.kind, id: key.slice(key.indexOf(':') + 1) });
    }
    let list = hits;
    if (add) {
      const cur = S.multi.length ? S.multi : S.sel && S.sel.kind !== 'image' && S.sel.pi === pi ? [S.sel] : [];
      list = [...cur, ...hits.filter((h) => !cur.some((c) => c.id === h.id && c.kind === h.kind))];
    }
    applySelection(list);
  };
  addEventListener('pointermove', mm); addEventListener('pointerup', up);
}

/** Kelompokkan teks per baris (atas ke bawah) lalu kiri ke kanan. */
function readingOrder(items) {
  const arr = [...items].sort((a, b) => b.y - a.y);
  const lines = [];
  for (const t of arr) {
    const ln = lines.find((l) => Math.abs(l.y - t.y) < Math.max(t.fs, l.fs) * 0.4);
    if (ln) ln.items.push(t); else lines.push({ y: t.y, fs: t.fs, items: [t] });
  }
  lines.sort((a, b) => b.y - a.y);
  lines.forEach((l) => l.items.sort((a, b) => a.x - b.x));
  return lines;
}
const joinParts = (parts, sep) => parts.reduce((acc, p) => (acc === null ? p : acc + (/\s$/.test(acc) || /^\s/.test(p) ? '' : sep) + p), null) ?? '';

function mergeSelected(oneLine) {
  if (S.multi.length < 2) return;
  const pi = S.multi[0].pi, P = S.pages[pi];
  const items = S.multi.map(findItem).filter(Boolean);
  if (items.length < 2) return;
  const snap = snapshot();
  const lines = readingOrder(items);
  const flat = lines.flatMap((l) => l.items);
  const first = flat[0];
  flat.forEach((t) => t.orig && ensureSampled(pi, t));
  // potongan yang menempel (jarak < ~0,18 em, mis. huruf kapital + small caps) disambung TANPA spasi
  const lineStrs = lines.map((l) => l.items.reduce((acc, t, i) => {
    if (i === 0) return t.str.trim();
    const a = l.items[i - 1];
    const gap = t.x - (a.x + (a.orig ? a.orig.w : a.fs * 0.5 * a.str.length));
    return acc + (gap < a.fs * 0.18 ? '' : ' ') + t.str.trim();
  }, ''));
  const sizes = flat.map((t) => t.fs), fontsDiffer = flat.some((t) => t.orig && first.orig && t.orig.fontId !== first.orig.fontId);
  first.mixed = Math.max(...sizes) - Math.min(...sizes) > 0.03 * Math.max(...sizes) || fontsDiffer
    ? { sizes: [...new Set(sizes.map((v) => Math.round(v * 10) / 10))], fonts: fontsDiffer } : null;
  first.str = oneLine ? joinParts(lineStrs, ' ') : lineStrs.join('\n');
  first.lh = !oneLine && lines.length > 1 ? Math.abs(lines[0].y - lines[1].y) : null;
  first.changed = true; first.deleted = false;
  for (const t of flat.slice(1)) {
    if (t.orig) { t.deleted = true; t.changed = true; }
    else P.added = P.added.filter((a) => a.id !== t.id);
  }
  pushHistory(snap);
  S.multi = [];
  buildOverlay(pi);
  select({ pi, kind: first.orig ? 'text' : 'added', id: first.id });
  if (first.mixed) status(`${items.length} teks digabung, TAPI potongannya berukuran${first.mixed.fonts ? '/berfont' : ''} berbeda (${first.mixed.sizes.join(', ')} pt, mungkin small caps): hasil memakai satu ukuran. Tekan Undo kalau tidak diinginkan.`, 'warn');
  else status(`${items.length} teks digabung menjadi satu${first.lh ? ' (multi‑baris)' : ''}`, 'ok');
}
function deleteMulti() {
  if (!S.multi.length) return;
  const pi = S.multi[0].pi, P = S.pages[pi];
  const snap = snapshot();
  for (const m of S.multi) {
    const t = findItem(m);
    if (!t) continue;
    if (t.orig) { ensureSampled(pi, t); t.deleted = true; t.changed = true; }
    else P.added = P.added.filter((a) => a.id !== t.id);
  }
  pushHistory(snap);
  S.multi = []; S.sel = null;
  buildOverlay(pi); markSelected(); renderPanel();
}
function renderMultiPanel(panel) {
  const items = S.multi.map(findItem).filter(Boolean);
  const lines = readingOrder(items);
  const rows = lines.flatMap((l, li) => l.items.map((t) => `<li><span class="ln">${li + 1}</span>${esc(t.str.length > 46 ? t.str.slice(0, 46) + '…' : t.str)}</li>`)).join('');
  panel.innerHTML = `
    <h3>${items.length} teks dipilih</h3>
    <ol class="mlist">${rows}</ol>
    <button id="m-merge" class="btn primary wide">⛓ Gabung jadi 1 teks</button>
    ${lines.length > 1 ? '<button id="m-merge1" class="btn wide">⛓ Gabung jadi 1 baris</button>' : ''}
    <button id="m-del" class="btn wide danger">Hapus semua</button>
    <div class="hint small">Urutan sesuai urutan baca (atas→bawah, kiri→kanan). Font, ukuran, dan warna mengikuti teks pertama. ${lines.length > 1 ? '“Gabung jadi 1 teks” mempertahankan jarak baris asli; “1 baris” menyambung dengan spasi.' : ''} Shift/Ctrl+klik menambah atau mengurangi pilihan; seret di area kosong untuk memilih dengan kotak.</div>`;
  $('#m-merge').onclick = () => mergeSelected(false);
  if ($('#m-merge1')) $('#m-merge1').onclick = () => mergeSelected(true);
  $('#m-del').onclick = deleteMulti;
}

// ---------------------------------------------------------------- toolbar mengambang
const fbar = el('div', 'fbar');
fbar.hidden = true;
document.body.appendChild(fbar);
fbar.addEventListener('mousedown', (e) => e.preventDefault()); // jaga seleksi teks
fbar.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'merge') return mergeSelected(false);
  if (act === 'merge1') return mergeSelected(true);
  if (act === 'mdel') return deleteMulti();
  const it = getSel();
  if (!act || !it) return;
  if (act === 'edit') beginEdit(S.sel.pi, it, S.sel.kind, null, S.textSel);
  else if (act === 'done') document.activeElement?.blur();
  else if (act === 'replace') $('#i-replace')?.click();
  else if (act === 'del') ($('#p-del') || $('#i-del'))?.click();
});
function updateToolbar() {
  if (S.pdf && S.multi.length >= 2) {
    const nodes = S.multi.map((m) => S.pages[m.pi]?.nodes.get(`${m.kind}:${m.id}`)?.node).filter(Boolean);
    if (!nodes.length) { fbar.hidden = true; return; }
    const rs = nodes.map((n) => n.getBoundingClientRect());
    const r = { left: Math.min(...rs.map((x) => x.left)), top: Math.min(...rs.map((x) => x.top)), bottom: Math.max(...rs.map((x) => x.bottom)) };
    const vr = $('#viewer').getBoundingClientRect();
    if (r.bottom < vr.top + 4 || r.top > vr.bottom - 4) { fbar.hidden = true; return; }
    const multiLine = readingOrder(S.multi.map(findItem).filter(Boolean)).length > 1;
    fbar.innerHTML = `<span class="cnt">${S.multi.length} teks</span><button data-act="merge" class="ok">⛓ Gabung</button>${multiLine ? '<button data-act="merge1">1 baris</button>' : ''}<button data-act="mdel">🗑 Hapus</button>`;
    fbar.hidden = false;
    const w = fbar.offsetWidth;
    let top = r.top - 42;
    if (top < vr.top + 4) top = r.bottom + 8;
    fbar.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    fbar.style.top = top + 'px';
    return;
  }
  const it = S.pdf && getSel();
  const rec = it && S.pages[S.sel.pi]?.nodes.get(`${S.sel.kind}:${S.sel.id}`);
  if (!rec || it.deleted) { fbar.hidden = true; return; }
  const r = rec.node.getBoundingClientRect();
  const vr = $('#viewer').getBoundingClientRect();
  if (r.bottom < vr.top + 4 || r.top > vr.bottom - 4) { fbar.hidden = true; return; }
  const editing = document.activeElement === rec.node;
  let h = '';
  if (isImg(it)) h += '<button data-act="replace">⇄ Ganti</button>';
  else if (editing) h += '<button data-act="done" class="ok">✔ Selesai</button>';
  else h += `<button data-act="edit" class="ok">✎ ${S.textSel ? 'Edit bagian terpilih' : 'Edit teks'}</button>`;
  h += '<button data-act="del">🗑 Hapus</button>';
  fbar.innerHTML = h;
  fbar.hidden = false;
  const w = fbar.offsetWidth;
  let top = r.top - 42;
  if (top < vr.top + 4) top = r.bottom + 8;
  fbar.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  fbar.style.top = top + 'px';
}
// sebagian teks yang diseret/dipilih dengan mouse -> tombol menjadi "Edit bagian terpilih"
document.addEventListener('selectionchange', () => {
  if (!S.sel) return;
  const it = getSel();
  if (!it || isImg(it)) return;
  const rec = S.pages[S.sel.pi]?.nodes.get(`${S.sel.kind}:${S.sel.id}`);
  if (!rec || document.activeElement === rec.node) return;
  const sel = getSelection();
  const tn = rec.node.firstChild;
  let next = null;
  if (sel.rangeCount && !sel.isCollapsed && tn && sel.anchorNode === tn && sel.focusNode === tn) {
    next = { start: Math.min(sel.anchorOffset, sel.focusOffset), end: Math.max(sel.anchorOffset, sel.focusOffset) };
  }
  if (JSON.stringify(next) !== JSON.stringify(S.textSel)) { S.textSel = next; updateToolbar(); }
});
$('#viewer').addEventListener('scroll', () => updateToolbar(), { passive: true });
addEventListener('resize', () => updateToolbar());
function markSelected() {
  document.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel'));
  document.querySelectorAll('.hnd').forEach((n) => n.remove());
  for (const m of S.multi) S.pages[m.pi]?.nodes.get(`${m.kind}:${m.id}`)?.node.classList.add('sel');
  if (!S.sel) return;
  const P = S.pages[S.sel.pi];
  const rec = P?.nodes.get(`${S.sel.kind}:${S.sel.id}`);
  if (!rec) return;
  rec.node.classList.add('sel');
  if (rec.node.classList.contains('imgbox')) {
    const it = getSel();
    if (it) addHandles(S.sel.pi, it, S.sel.kind, rec.node);
  }
}
function getSel() {
  if (!S.sel) return null;
  const P = S.pages[S.sel.pi];
  if (S.sel.kind === 'text') return P.texts.find((t) => t.id === S.sel.id);
  if (S.sel.kind === 'image') return P.images.find((t) => t.id === S.sel.id);
  return P.added.find((t) => t.id === S.sel.id);
}
const isImg = (it) => it && ('w' in it) && !('str' in it);

// ---------------------------------------------------------------- tambah
function setMode(m) {
  S.mode = m;
  $('#pages').classList.toggle('adding', m === 'text');
  $('#btn-add-text').classList.toggle('on', m === 'text');
  status(m === 'text' ? 'Klik di halaman untuk menaruh teks baru (Esc untuk batal)' : '');
}
function placeText(pi, e) {
  const P = S.pages[pi];
  const [x, y] = pdfPoint(P, e);
  pushHistory();
  const a = {
    id: 'n' + ++S.seq, type: 'text', str: 'Teks baru', x, y, fs: 14, angle: 0, lh: null, tr: 0, mixed: null,
    color: [0, 0, 0], font: { family: 'sans', bold: false, italic: false },
  };
  P.added.push(a);
  setMode(null);
  mountText(pi, a, 'added');
  select({ pi, kind: 'added', id: a.id });
  const node = P.nodes.get(`added:${a.id}`).node;
  node.contentEditable = 'plaintext-only';
  node.focus();
  const r = document.createRange(); r.selectNodeContents(node.firstChild); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
async function addImageFile(file) {
  const pi = S.curPage, P = S.pages[pi];
  const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const buf = await file.arrayBuffer();
  const bmp = await createImageBitmap(new Blob([buf], { type: mime }));
  const key = await addAsset(new Blob([buf]), mime);
  const pw = P.vp.width / P.vp.scale, ph = P.vp.height / P.vp.scale;
  const w = Math.min(bmp.width * 0.75, pw * 0.5), h = w * (bmp.height / bmp.width);
  pushHistory();
  const a = { id: 'n' + ++S.seq, type: 'image', asset: key, x: (pw - w) / 2, y: (ph - h) / 2, w, h };
  P.added.push(a);
  mountAdded(pi, a);
  select({ pi, kind: 'added', id: a.id });
  P.dom.page.scrollIntoView({ block: 'nearest' });
}
function removeAdded(pi, id) {
  const P = S.pages[pi];
  P.added = P.added.filter((a) => a.id !== id);
  const rec = P.nodes.get(`added:${id}`);
  rec?.node.remove(); P.nodes.delete(`added:${id}`);
  if (S.sel?.id === id) { S.sel = null; renderPanel(); }
}

// ---------------------------------------------------------------- bandingkan font dengan aslinya
const LV = { ok: 0, warn: 1, bad: 2 };
const worst = (a, b) => (LV[a] >= LV[b] ? a : b);
const sizeRound = (v) => Math.round(v * 10) / 10;

async function buildReport() {
  const rows = [];
  for (let pi = 0; pi < S.pages.length; pi++) {
    const P = S.pages[pi];
    if (!P?.ready) continue;
    for (const t of P.texts) {
      if (!t.changed || t.deleted || !t.orig) continue;
      ensureSampled(pi, t);
      const css = fontCss(t);
      await css.load();
      const o = t.orig;
      const notes = [], fixes = [];
      let level = 'ok';
      const add = (lv, text) => { notes.push({ lv, text }); level = worst(level, lv); };
      const usingOrig = t.font.family === 'orig';
      const custom = customFonts.has(t.font.family);

      // rupa font yang dipakai vs piksel asli (diukur pada ukuran asli)
      let m = null, missing = [];
      let usingLabel = usingOrig ? 'Font asli PDF' : famLabel(t.font.family) + variantLabel(t.font);
      if (usingOrig) {
        const rec = origFonts.get(o.fontId);
        missing = [...new Set([...t.str].filter((c) => c.trim() && !rec.fk.hasGlyphForCodePoint(c.codePointAt(0))))];
      }
      if (usingOrig && !missing.length) {
        // semua huruf ada di font asli: ukur lebar string asli dengan font itu terhadap halaman (bukan sekadar anggap identik)
        try { m = measureFont({ canvas: P.dom.canvas, vp: P.vp, dpr: dpr(), t, family: css.family }); } catch (_) { m = { skipped: 'gagal mengukur' }; }
        if (m && !m.skipped && (Math.abs(m.widthRatio - 1) <= 0.03 || (o.tr && o.trFit != null && o.trFit < 0.03))) { m.fontOk = true; m.iou = Math.max(m.iou, 0.99); } // lebar cocok: selisih piksel hanya beda renderer
      } else {
        // font pengganti (atau cadangan untuk huruf yang tak ada di subset asli) vs rupa asli di halaman
        let fam = css.family;
        if (usingOrig) {
          const fcss = cssFor(fbOf(t)); await fcss.load(); fam = fcss.family;
          usingLabel = `Font asli PDF + pengganti untuk huruf baru (${missing.join(' ')}): ${famLabel(fbOf(t).family) + variantLabel(fbOf(t))}`;
        }
        try { m = measureFont({ canvas: P.dom.canvas, vp: P.vp, dpr: dpr(), t, family: fam }); } catch (_) { m = { skipped: 'gagal mengukur' }; }
        // teks ber-jarak huruf: skor piksel satu string tak andal (selisih kecil menggeser semua huruf); jarak huruf asli
        // sudah dicocokkan dari posisi huruf, jadi cukup beri tahu huruf mana yang memakai font pengganti
        if (usingOrig && o.tr && o.trFit != null && o.trFit < 0.03 && m && !m.skipped) { m.iou = Math.max(m.iou, 0.99); m.widthRatio = 1; m.fontOk = false; m.trNote = missing; }
      }
      const ok = m && !m.skipped;
      const matchedSize = ok && !usingOrig ? o.fs / m.widthRatio : null;       // ukuran agar lebar sama dengan aslinya
      const sizeIsMatched = matchedSize != null && Math.abs(t.fs - matchedSize) < 0.2;

      // 0) font diganti dari pilihan awal
      const d = t.defFont;
      if (t.font.family !== d.family || (!usingOrig && !custom && (t.font.bold !== d.bold || t.font.italic !== d.italic))) {
        const label = d.family === 'orig' ? 'font asli PDF' : famLabel(d.family) + variantLabel(d);
        add('warn', 'Font diganti dari pilihan awal');
        fixes.push({ label: `Kembalikan font awal (${label})`, first: true, run: () => { t.font = { ...d }; } });
      }
      // 1) atribut yang diubah dibanding aslinya
      if (Math.abs(t.fs - o.fs) > 0.15 && !sizeIsMatched) {
        add('warn', `Ukuran ${sizeRound(t.fs)} pt (asli ${sizeRound(o.fs)} pt)`);
        fixes.push({ label: `Kembalikan ukuran ${sizeRound(o.fs)} pt`, run: () => { t.fs = o.fs; } });
      }
      const nowBold = usingOrig ? o.font.bold : t.font.bold, nowItalic = usingOrig ? o.font.italic : t.font.italic;
      if (!custom) {
        if (nowBold !== o.font.bold) { add('warn', nowBold ? 'Lebih tebal dari aslinya' : 'Lebih tipis dari aslinya'); fixes.push({ label: nowBold ? 'Hilangkan tebal' : 'Jadikan tebal', run: () => setStyle(t, 'bold', o.font.bold) }); }
        if (nowItalic !== o.font.italic) { add('warn', nowItalic ? 'Miring, padahal aslinya tegak' : 'Tegak, padahal aslinya miring'); fixes.push({ label: nowItalic ? 'Hilangkan miring' : 'Jadikan miring', run: () => setStyle(t, 'italic', o.font.italic) }); }
      }
      if (t.origColor && Math.hypot(t.color[0] - t.origColor[0], t.color[1] - t.origColor[1], t.color[2] - t.origColor[2]) > 50) {
        add('warn', 'Warna teks berbeda dari aslinya');
        fixes.push({ label: 'Kembalikan warna asli', run: () => { t.color = t.origColor.slice(); } });
      }
      if (t.mixed) add('bad', `Gabungan potongan berukuran${t.mixed.fonts ? '/berfont' : ''} berbeda (${t.mixed.sizes.join(', ')} pt, mungkin small caps) ditulis dengan satu ukuran (${sizeRound(t.fs)} pt): tampilan tidak akan sama dengan aslinya`);
      if (o.tr && Math.abs((t.tr || 0) - o.tr) > 15) {
        add('warn', `Jarak huruf ${Math.round(t.tr || 0)} (asli ≈ ${o.tr})`);
        fixes.push({ label: `Kembalikan jarak huruf asli (${o.tr})`, run: () => { t.tr = o.tr; } });
      }
      if (m?.trNote?.length) add('warn', `Huruf baru (${m.trNote.join(' ')}) memakai font pengganti; bentuknya bisa sedikit berbeda dari font asli`);
      // 2) kecocokan pengukuran
      let sim = null;
      if (ok) {
        sim = Math.round(m.iou * 100);
        const dw = (m.widthRatio * t.fs) / o.fs + ((((t.tr || 0) - (o.tr || 0)) / 1000) * t.fs * [...o.str].length) / o.w - 1; // lebar string asli pada ukuran sekarang vs lebar asli
        if (Math.abs(dw) > 0.08) add('bad', `Teks asli akan ${dw > 0 ? 'lebih lebar' : 'lebih sempit'} ${Math.round(Math.abs(dw) * 100)}% dengan font ini`);
        else if (Math.abs(dw) > 0.03) add('warn', `Lebar huruf ${dw > 0 ? 'lebih lebar' : 'lebih sempit'} ${Math.round(Math.abs(dw) * 100)}% dari aslinya`);
        if (Math.abs(dw) > 0.03 && !usingOrig) fixes.push({ label: `Samakan lebar (ukuran ${sizeRound(matchedSize)} pt)`, optional: true, run: () => { t.fs = matchedSize; } });
        if (Math.abs(dw) > 0.03 && [...o.str].length > 1) {
          // alternatif: ukuran tetap, selisih lebar dibagi rata ke jarak antar huruf
          const candW = m.widthRatio * o.w * (t.fs / o.fs);                 // lebar string asli (pt) dengan font+ukuran sekarang
          const candNoTr = candW - ((o.tr || 0) / 1000) * t.fs * [...o.str].length;
          const tr = Math.round((((o.w - candNoTr) / [...o.str].length) / t.fs) * 1000);
          if (Math.abs(tr) <= 200) fixes.push({ label: `Samakan lebar lewat jarak huruf (${tr > 0 ? '+' : ''}${tr}), ukuran tetap`, optional: true, run: () => { t.tr = tr; } });
        }
        const wr = m.weightRatio;
        if (wr > 1.4 || wr < 0.7) add('bad', wr > 1 ? `Goresan ±${Math.round((wr - 1) * 100)}% lebih tebal dari aslinya` : `Goresan ±${Math.round((1 - wr) * 100)}% lebih tipis dari aslinya`);
        else if (wr > 1.18 || wr < 0.85) add('warn', wr > 1 ? `Goresan sedikit lebih tebal (±${Math.round((wr - 1) * 100)}%)` : `Goresan sedikit lebih tipis (±${Math.round((1 - wr) * 100)}%)`);
        if ((wr > 1.18 || wr < 0.85) && !usingOrig && !custom) {
          const wantBold = wr < 1;
          if (t.font.bold !== wantBold) fixes.push({ label: wantBold ? 'Coba tebalkan' : 'Coba tipiskan', optional: true, run: () => setStyle(t, 'bold', wantBold) });
        }
        if (sim < SIM_THRESHOLD) add(sim < 45 ? 'bad' : 'warn', `Kemiripan bentuk ${sim}% (di bawah ${SIM_THRESHOLD}%)`);
      }
      if (!notes.length) notes.push({ lv: 'ok', text: m?.fontOk ? 'Huruf asli cocok dengan aslinya (lebar & bentuk)' : 'Cocok dengan aslinya' });
      rows.push({ pi, id: t.id, str: t.str, level, notes, fixes, sim, m, family: css.family, skipped: m?.skipped, using: usingLabel });
    }
  }
  return rows;
}
// ubah bold/italic; bila sedang memakai font asli PDF, pindah ke font cadangannya dulu
function setStyle(t, key, val) {
  if (t.font.family === 'orig') t.font = { ...fbOf(t) };
  t.font[key] = val;
}
async function runComparison({ open = true } = {}) {
  S.report = await buildReport();
  decorateReport();
  if (open) { S.sel = null; S.multi = []; markSelected(); renderPanel(); }
  return S.report;
}
function decorateReport() {
  document.querySelectorAll('.cmp-ok,.cmp-warn,.cmp-bad').forEach((n) => n.classList.remove('cmp-ok', 'cmp-warn', 'cmp-bad'));
  for (const r of S.report || []) S.pages[r.pi]?.nodes.get(`text:${r.id}`)?.node.classList.add('cmp-' + r.level);
}
function closeReport() { S.report = null; decorateReport(); renderPanel(); }
// Terapkan satu perbaikan (f) atau semua yang bukan opsional (bertahap, karena satu perbaikan bisa mengubah hasil ukur).
async function applyFixes(f, row) {
  const snap = snapshot();
  const touched = (r, fn) => { const t = S.pages[r.pi].texts.find((x) => x.id === r.id); if (t) { fn(); t.changed = true; applyText(r.pi, t, 'text'); } };
  if (f) touched(row, f.run);
  else {
    for (let round = 0; round < 3; round++) {
      const rows = (await buildReport()).filter((r) => r.fixes.some((x) => !x.optional));
      if (!rows.length) break;
      for (const r of rows) {
        const list = r.fixes.filter((x) => !x.optional);
        const first = list.find((x) => x.first);
        for (const x of first ? [first] : list) touched(r, x.run);
      }
    }
  }
  pushHistory(snap);
  await runComparison({ open: false });
  renderPanel();
}
function renderReportPanel(panel) {
  const rows = S.report;
  const icon = { ok: '✓', warn: '⚠', bad: '✖' };
  const counts = { ok: 0, warn: 0, bad: 0 };
  rows.forEach((r) => counts[r.level]++);
  const fixable = rows.filter((r) => r.fixes.some((f) => !f.optional) && r.level !== 'ok');
  panel.innerHTML = `
    <h3>Perbandingan dengan aslinya</h3>
    ${rows.length ? `<div class="hint"><b>${rows.length}</b> teks diedit: <span class="lv ok">✓ ${counts.ok}</span> <span class="lv warn">⚠ ${counts.warn}</span> <span class="lv bad">✖ ${counts.bad}</span></div>` : '<div class="hint">Belum ada teks yang diedit.</div>'}
    <ul class="rep">${rows.map((r, i) => `
      <li class="lv-${r.level}" data-i="${i}">
        <div class="rt"><span class="lv ${r.level}">${icon[r.level]}</span> <span class="rs">${esc(r.str.length > 38 ? r.str.slice(0, 38) + '…' : r.str)}</span></div>
        <div class="rm">${esc(r.using)}${r.sim != null ? ' · kemiripan bentuk ' + r.sim + '%' : ''}${r.skipped ? ' · tidak diukur (' + esc(r.skipped) + ')' : ''}</div>
        ${r.notes.map((n) => `<div class="rn ${n.lv}">${esc(n.text)}</div>`).join('')}
        ${r.fixes.length || (r.sim != null && r.sim < SIM_THRESHOLD) ? `<div class="rf">${r.fixes.map((f, j) => `<button class="btn sm" data-i="${i}" data-j="${j}">${esc(f.label)}</button>`).join('')}${r.sim != null && r.sim < SIM_THRESHOLD ? `<button class="btn sm ask" data-ask="${i}">🤖 Tanya Claude</button>` : ''}</div>` : ''}
      </li>`).join('')}</ul>
    ${fixable.length ? '<button id="r-all" class="btn primary wide">Terapkan semua perbaikan</button>' : ''}
    <button id="r-again" class="btn wide">Periksa ulang</button>
    <button id="r-close" class="btn wide">Tutup laporan</button>
    <div class="hint small">Teks dengan kemiripan bentuk di bawah ${SIM_THRESHOLD}% mendapat tombol <b>🤖 Tanya Claude</b> (gambar perbandingan + prompt siap ditempel; tidak ada yang dikirim otomatis).</div>
    <div class="hint small">Pengukuran: teks asli dirender ulang dengan font yang dipakai pada ukuran aslinya, lalu dibandingkan dengan piksel PDF (lebar, ketebalan goresan, bentuk). Klik sebuah baris untuk memilih teksnya.</div>`;
  panel.querySelectorAll('li[data-i]').forEach((li) => li.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    const r = rows[+li.dataset.i];
    select({ pi: r.pi, kind: 'text', id: r.id });
    S.pages[r.pi].nodes.get(`text:${r.id}`)?.node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }));
  panel.querySelectorAll('button[data-ask]').forEach((b) => b.addEventListener('click', () => openAskDialog(rows[+b.dataset.ask])));
  panel.querySelectorAll('button[data-j]').forEach((b) => b.addEventListener('click', () => { const r = rows[+b.dataset.i]; applyFixes(r.fixes[+b.dataset.j], r); }));
  if ($('#r-all')) $('#r-all').onclick = () => applyFixes(null);
  $('#r-again').onclick = () => runComparison();
  $('#r-close').onclick = closeReport;
}

// ---------------------------------------------------------------- tanya Claude (gambar + prompt, ditempel pengguna sendiri)
async function openAskDialog(row) {
  const t = S.pages[row.pi].texts.find((x) => x.id === row.id);
  if (!t) return;
  document.querySelector('#ask')?.remove();
  const dlg = el('div', 'askback');
  dlg.id = 'ask';
  dlg.innerHTML = `
    <div class="askbox" role="dialog" aria-label="Tanya Claude">
      <div class="askhead"><b>Tanya Claude</b><button class="btn sm" data-a="close">✕</button></div>
      <div class="askbody">
        <div class="askimg"><div class="hint">Menyiapkan gambar…</div></div>
        <label>Prompt (boleh diedit)<textarea id="ask-prompt" rows="12" spellcheck="false"></textarea></label>
        <div class="askbtns">
          <button class="btn primary" data-a="open" disabled>Buka Claude (salin gambar)</button>
          <button class="btn" data-a="img" disabled>Salin gambar</button>
          <button class="btn" data-a="prompt">Salin prompt</button>
          <button class="btn" data-a="dl" disabled>Unduh gambar</button>
        </div>
        <div id="ask-msg" class="hint small">Gambar dan teks hanya disiapkan di sini. Kamu sendiri yang menempelnya ke Claude; tidak ada yang terkirim otomatis.</div>
      </div>
    </div>`;
  document.body.appendChild(dlg);
  const prompt = buildPrompt(row, t);
  dlg.querySelector('#ask-prompt').value = prompt;
  const msg = (m, kind) => { const e = dlg.querySelector('#ask-msg'); e.textContent = m; e.className = 'hint small ' + (kind || ''); };
  let img = null;
  const close = () => { dlg.remove(); if (img) URL.revokeObjectURL(img.url); };
  try {
    const css = fontCss(t); await css.load();
    img = await buildComparisonImage({ pdfPage: S.pages[row.pi].pdfPage, t, family: css.family });
    dlg.querySelector('.askimg').innerHTML = `<img alt="Perbandingan asli dan hasil edit" src="${img.url}">`;
    dlg.querySelectorAll('button[disabled]').forEach((b) => (b.disabled = false));
  } catch (e) { console.error(e); msg('Gagal membuat gambar: ' + e.message, 'err'); }
  const curPrompt = () => dlg.querySelector('#ask-prompt').value;
  const copyImg = (blobOrPromise) => navigator.clipboard.write([new ClipboardItem({ 'image/png': blobOrPromise })]);
  dlg.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (e.target === dlg || a === 'close') return close();
    if (!a || !img) { if (a === 'prompt') { await navigator.clipboard.writeText(curPrompt()); msg('Prompt disalin.', 'ok'); } return; }
    try {
      if (a === 'prompt') { await navigator.clipboard.writeText(curPrompt()); msg('Prompt disalin.', 'ok'); }
      else if (a === 'img') { await copyImg(img.blob); msg('Gambar disalin. Tekan Ctrl+V di kolom chat Claude.', 'ok'); }
      else if (a === 'dl') {
        const l = document.createElement('a'); l.href = img.url; l.download = 'perbandingan-font.png'; document.body.appendChild(l); l.click(); l.remove();
      } else if (a === 'open') {
        const w = window.open('about:blank', '_blank'); // dibuka dalam klik agar tidak diblokir
        let copied = true;
        try { await copyImg(img.blob); } catch { copied = false; }
        const url = claudeUrl(curPrompt());
        if (w) w.location.href = url; else window.open(url, '_blank');
        msg(copied ? 'Claude dibuka dengan prompt terisi. Tekan Ctrl+V di kolom chat untuk menempel gambar.' : 'Claude dibuka dengan prompt terisi. Gambar tidak bisa disalin otomatis: pakai “Unduh gambar” lalu seret ke chat.', copied ? 'ok' : 'warn');
      }
    } catch (err) { msg('Gagal: ' + err.message + ' — gunakan “Unduh gambar”.', 'err'); }
  });
}

// ---------------------------------------------------------------- panel
function renderPanel(soft) {
  updateToolbar();
  const panel = $('#panel');
  if (soft && panel.contains(document.activeElement) && document.activeElement.tagName !== 'BUTTON') return;
  if (!S.pdf) { panel.innerHTML = '<div class="hint">Buka PDF untuk mulai.</div>'; return; }
  if (S.multi.length >= 2) return renderMultiPanel(panel);
  const it = getSel();
  if (!it) return S.report ? renderReportPanel(panel) : renderDocPanel(panel);
  if (!isImg(it)) return renderTextPanel(panel, it);
  renderImagePanel(panel, it);
}

const variantLabel = (f) => (f.bold ? ' Bold' : '') + (f.italic ? ' Italic' : '');
const famLabel = (id) => GENERIC[id]?.label || libLabel(id);

function fontOptions(cur, t) {
  const opt = (v, label) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(label)}</option>`;
  let h = '';
  if (t.orig && origFonts.get(t.orig.fontId)?.usable) h += `<optgroup label="Dari PDF">${opt('orig', 'Font asli PDF — ' + t.orig.font.realName)}</optgroup>`;
  h += '<optgroup label="Standar PDF">' + Object.keys(GENERIC).map((k) => opt(k, GENERIC[k].label)).join('') + '</optgroup>';
  h += '<optgroup label="Library bawaan">' + LIB.filter((f) => !['arimo', 'tinos', 'cousine'].includes(f.id)).map((f) => opt(f.id, f.label)).join('') + '</optgroup>';
  if (customFonts.size) h += '<optgroup label="Unggahan">' + [...customFonts.values()].map((f) => opt(f.id, '★ ' + f.name)).join('') + '</optgroup>';
  return h;
}

function renderDocPanel(panel) {
  const fonts = new Map();
  S.pages.forEach((P) => P?.texts.forEach((t) => {
    const k = t.orig.fontId;
    const f = fonts.get(k) || { n: 0, o: t.orig };
    f.n++; fonts.set(k, f);
  }));
  let rows = '';
  [...fonts.entries()].sort((a, b) => b[1].n - a[1].n).forEach(([id, v]) => {
    const f = v.o.font, usable = origFonts.get(id)?.usable;
    const sub = usable ? '✓ font asli PDF' : (f.exact ? '' : '≈ ') + famLabel(f.family) + variantLabel(f);
    rows += `<tr><td title="${esc(f.realName)}">${esc(f.realName)}</td><td>${v.n}</td><td title="${esc(sub)}">${esc(sub)}</td></tr>`;
  });
  panel.innerHTML = `
    <h3>Dokumen</h3>
    <div class="hint">${esc(S.name)} · ${S.pdf.numPages} halaman<br>Klik teks atau gambar untuk mengedit.</div>
    <h3>Font terdeteksi</h3>
    ${rows ? `<table class="fonts"><tr><th>Font asli</th><th>Teks</th><th>Dipakai</th></tr>${rows}</table>` : '<div class="hint">Menunggu halaman dimuat…</div>'}
    <div class="hint small"><b>✓ font asli PDF</b>: huruf yang sudah ada dipakai langsung dari font di PDF; huruf baru diambil dari font pengganti dengan nama yang sama (bila ada di library). <b>≈</b> = font tidak dikenali, ditebak dari bentuknya — unggah file font aslinya (.ttf/.otf) untuk hasil identik.</div>
    <h3>Pintasan</h3>
    <div class="hint small">Ctrl+Z / Ctrl+Shift+Z: undo/redo · Esc: selesai edit · Delete: hapus gambar</div>`;
}

function renderTextPanel(panel, t) {
  const o = t.orig;
  const isCustom = customFonts.has(t.font.family);
  const sameFontCount = o ? S.pages.reduce((n, P) => n + (P ? P.texts.filter((x) => x.orig.fontId === o.fontId).length : 0), 0) : 0;
  const usable = o && origFonts.get(o.fontId)?.usable;
  const fb = o && fbOf(t);
  panel.innerHTML = `
    <h3>${o ? 'Teks' : 'Teks baru'}</h3>
    ${o ? `<div class="fontcard">
      <div class="lbl">Font asli terdeteksi</div>
      <div class="big">${esc(o.font.realName)}</div>
      <div class="meta">${esc(o.font.type || '—')} · ${r1(o.fs)} pt · ${o.font.embedded ? 'ter-embed di PDF' : 'tidak ter-embed'}</div>
      <div class="meta">${usable ? '✓ Huruf yang ada dipakai dari font asli. ' : ''}${usable ? 'Huruf baru' : 'Pengganti'}: <b>${esc(famLabel(fb.family) + variantLabel(fb))}</b> (${esc(o.font.why)})</div>
    </div>` : ''}
    <label>Font untuk edit
      <select id="p-family">${fontOptions(t.font.family, t)}</select>
    </label>
    <div class="row">
      <button id="p-bold" class="tgl ${t.font.bold ? 'on' : ''}" ${isCustom ? 'disabled' : ''}><b>B</b></button>
      <button id="p-italic" class="tgl ${t.font.italic ? 'on' : ''}" ${isCustom ? 'disabled' : ''}><i>I</i></button>
      <label class="inline">Ukuran <input id="p-size" type="number" min="1" max="400" step="0.5" value="${r1(t.fs)}"></label>
    </div>
    <div class="row">
      <label class="inline" title="Jarak antar huruf (tracking), satuan 1/1000 em seperti di InDesign/Illustrator. Positif = lebih renggang, negatif = lebih rapat.">Jarak huruf <input id="p-track" type="number" min="-200" max="1000" step="5" value="${Math.round(t.tr || 0)}"></label>
      <button id="p-track0" class="btn">Reset</button>
    </div>
    <div class="row">
      <label class="inline">Warna teks <input id="p-color" type="color" value="${toHex(t.color)}"></label>
      ${o ? `<label class="inline" title="Warna kotak penutup teks asli">Latar <input id="p-bg" type="color" value="${toHex(t.bg)}"></label>` : ''}
    </div>
    <button id="p-upload" class="btn wide">Unggah font (.ttf / .otf)…</button>
    <input id="p-fontfile" type="file" accept=".ttf,.otf,.woff" hidden>
    ${o && sameFontCount > 1 ? `<button id="p-applyall" class="btn wide">Terapkan font ini ke ${sameFontCount} teks yang berfont asli sama</button>` : ''}
    <div class="row">
      ${o ? '<button id="p-reset" class="btn">Reset ke asli</button>' : ''}
      <button id="p-del" class="btn danger">Hapus teks</button>
    </div>
    <div class="hint small">Klik teks lalu tekan ✎ Edit (atau klik dua kali / Enter). Seret untuk memilih sebagian huruf. Tarik ikon ✥ untuk memindahkan.</div>`;

  const mut = (fn) => () => { const s = snapshot(); fn(); if (o) { t.changed = true; ensureSampled(S.sel.pi, t); } pushHistory(s); refreshSel(); };
  $('#p-family').onchange = (e) => mut(() => { t.font.family = e.target.value; })();
  const flip = (k) => mut(() => {
    if (t.font.family === 'orig') t.font = { ...fb };
    t.font[k] = !t.font[k];
  });
  $('#p-bold').onclick = flip('bold');
  $('#p-italic').onclick = flip('italic');
  $('#p-size').onchange = (e) => mut(() => { t.fs = Math.max(1, +e.target.value || t.fs); })();
  $('#p-track').onchange = (e) => mut(() => { t.tr = Math.max(-200, Math.min(1000, +e.target.value || 0)); })();
  $('#p-track0').onclick = mut(() => { t.tr = 0; });
  $('#p-color').oninput = (e) => { t.color = fromHex(e.target.value); t.changed = true; refreshSel(true); };
  $('#p-color').onchange = () => pushHistory(S._cs);
  $('#p-color').onfocus = () => { S._cs = snapshot(); };
  if ($('#p-bg')) {
    $('#p-bg').onfocus = () => { S._cs = snapshot(); };
    $('#p-bg').oninput = (e) => { t.bg = fromHex(e.target.value); t.changed = true; refreshSel(true); };
    $('#p-bg').onchange = () => pushHistory(S._cs);
  }
  $('#p-upload').onclick = () => $('#p-fontfile').click();
  $('#p-fontfile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const cf = await registerCustomFont(f);
      const s = snapshot(); t.font = { family: cf.id, bold: false, italic: false }; if (o) t.changed = true; pushHistory(s);
      refreshSel(); status('Font “' + cf.name + '” dipakai', 'ok');
    } catch (err) { status('Font tidak valid: ' + err.message, 'err'); }
  };
  if ($('#p-applyall')) $('#p-applyall').onclick = () => {
    const s = snapshot();
    S.pages.forEach((P, pi) => P?.texts.forEach((x) => {
      if (x.orig.fontId === o.fontId) { x.font = { ...t.font }; x.changed = true; ensureSampled(pi, x); }
    }));
    pushHistory(s);
    S.pages.forEach((P, i) => P?.ready && buildOverlay(i));
    status('Font diterapkan ke semua teks yang sama', 'ok');
  };
  if ($('#p-reset')) $('#p-reset').onclick = () => {
    const s = snapshot();
    Object.assign(t, { str: o.str, x: o.x, y: o.y, fs: o.fs, angle: o.angle, font: { ...t.defFont }, changed: false, deleted: false, lh: null, tr: o.tr || 0, mixed: null });
    pushHistory(s); refreshSel(); renderPanel();
  };
  $('#p-del').onclick = () => {
    const s = snapshot();
    if (o) { t.deleted = true; t.changed = true; ensureSampled(S.sel.pi, t); }
    else removeAdded(S.sel.pi, t.id);
    pushHistory(s);
    if (o) refreshSel();
    select(null);
  };
}

function refreshSel(typing) {
  if (!S.sel) return;
  const it = getSel();
  if (!it) return;
  if (isImg(it)) applyImage(S.sel.pi, it, S.sel.kind);
  else applyText(S.sel.pi, it, S.sel.kind, typing);
}

function renderImagePanel(panel, im) {
  const orig = S.sel.kind === 'image';
  panel.innerHTML = `
    <h3>${orig ? 'Gambar' : 'Gambar baru'}</h3>
    <div class="hint">${r1(im.w)} × ${r1(im.h)} pt${orig ? ' · gambar asli di PDF' : ''}</div>
    <button id="i-replace" class="btn wide">Ganti gambar…</button>
    <input id="i-file" type="file" accept="image/png,image/jpeg" hidden>
    ${orig ? `<label class="inline">Warna isian saat dihapus <input id="i-fill" type="color" value="${toHex(im.fill)}"></label>` : ''}
    <div class="row">
      ${orig ? '<button id="i-reset" class="btn">Reset</button>' : ''}
      <button id="i-del" class="btn danger">Hapus gambar</button>
    </div>
    <div class="hint small">Seret gambar untuk memindah, seret sudut untuk mengubah ukuran (Shift = bebas rasio).</div>`;
  const pi = S.sel.pi;
  $('#i-replace').onclick = () => $('#i-file').click();
  $('#i-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const mime = f.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const s = snapshot();
    const buf = await f.arrayBuffer();
    const bmp = await createImageBitmap(new Blob([buf], { type: mime }));
    const key = await addAsset(new Blob([buf]), mime);
    if (orig) { if (!im.sampled) await ensureAsset(pi, im, 'image'); im.changed = true; im.deleted = false; }
    im.asset = key;
    // sesuaikan rasio, pertahankan lebar
    im.h = im.w * (bmp.height / bmp.width);
    pushHistory(s); applyImage(pi, im, S.sel.kind); renderPanel();
  };
  if ($('#i-fill')) {
    $('#i-fill').onfocus = () => { S._cs = snapshot(); };
    $('#i-fill').oninput = (e) => { im.fill = fromHex(e.target.value); refreshSel(); };
    $('#i-fill').onchange = () => pushHistory(S._cs);
  }
  if ($('#i-reset')) $('#i-reset').onclick = () => {
    const s = snapshot();
    Object.assign(im, { x: im.orig.x, y: im.orig.y, w: im.orig.w, h: im.orig.h, changed: false, deleted: false, asset: null });
    pushHistory(s); applyImage(pi, im, 'image'); ensureAsset(pi, im, 'image'); renderPanel();
  };
  $('#i-del').onclick = () => {
    const s = snapshot();
    if (orig) { if (!im.sampled) { const f = sampleRing(S.pages[pi], im); if (f) im.fill = f; im.sampled = true; } im.changed = true; im.deleted = true; applyImage(pi, im, 'image'); }
    else removeAdded(pi, im.id);
    pushHistory(s); select(null);
  };
}

// ---------------------------------------------------------------- simpan
async function save() {
  try {
    status('Menyimpan…');
    const rep = await runComparison({ open: false }); // periksa kesamaan font sebelum menyimpan
    const { bytes, warnings } = await exportPdf(S.bytes, S.pages.map((P) => P && { texts: P.texts, images: P.images, added: P.added }), S.assets);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = S.name.replace(/\.pdf$/i, '') + '-edited.pdf';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    const diff = rep.filter((r) => r.level !== 'ok').length;
    const msgs = ['PDF tersimpan'];
    if (diff) msgs.push(`${diff} teks masih berbeda dari aslinya (lihat panel Perbandingan)`);
    if (warnings.length) msgs.push(`karakter tak didukung font diganti “?”: ${warnings.join(' ')}`);
    status(msgs.join(' · '), diff || warnings.length ? 'warn' : 'ok');
    if (diff && !S.sel && !S.multi.length) renderPanel();
  } catch (e) {
    console.error(e);
    status('Gagal menyimpan: ' + e.message, 'err');
  }
}
window.__save = async () => exportPdf(S.bytes, S.pages.map((P) => P && { texts: P.texts, images: P.images, added: P.added }), S.assets);

// ---------------------------------------------------------------- wiring
$('#btn-open').onclick = () => $('#file-pdf').click();
$('#file-pdf').onchange = (e) => e.target.files[0] && openPdf(e.target.files[0]);
$('#btn-undo').onclick = undo;
$('#btn-redo').onclick = redo;
$('#btn-save').onclick = save;
$('#btn-check').onclick = async () => { status('Membandingkan…'); const r = await runComparison(); status(r.length ? '' : 'Belum ada teks yang diedit', r.length ? '' : 'warn'); };
$('#btn-add-text').onclick = () => setMode(S.mode === 'text' ? null : 'text');
$('#btn-add-image').onclick = () => $('#file-image').click();
$('#file-image').onchange = (e) => { if (e.target.files[0]) addImageFile(e.target.files[0]); e.target.value = ''; };
const zoom = async (f) => {
  S.scale = Math.min(4, Math.max(0.3, S.scale * f));
  const y = $('#viewer').scrollTop / $('#viewer').scrollHeight;
  S.sel = null; S.multi = [];
  S.pages.forEach((P) => { if (P) P.ready = false; });
  await buildPages();
  $('#viewer').scrollTop = y * $('#viewer').scrollHeight;
  syncButtons(); renderPanel();
};
$('#zoom-in').onclick = () => zoom(1.2);
$('#zoom-out').onclick = () => zoom(1 / 1.2);

addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); if (S.pdf) save(); }
  else if (e.key === 'Escape' && S.mode) setMode(null);
  else if (e.key === 'Escape' && S.multi.length) select(null);
  else if (e.key === 'Enter' && S.sel && !document.activeElement?.isContentEditable && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement?.tagName || '') && getSel() && !isImg(getSel())) {
    e.preventDefault(); beginEdit(S.sel.pi, getSel(), S.sel.kind, null, S.textSel);
  }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && (S.sel || S.multi.length) && !document.activeElement?.isContentEditable && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) {
    const b = $('#i-del') || $('#p-del') || $('#m-del'); if (b) { e.preventDefault(); b.click(); }
  }
});
const viewer = $('#viewer');
viewer.addEventListener('dragover', (e) => e.preventDefault());
viewer.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = [...e.dataTransfer.files].find((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
  if (f) openPdf(f);
});
// preload font bawaan agar pengukuran baseline akurat
preloadGeneric();
syncButtons();
renderPanel();
