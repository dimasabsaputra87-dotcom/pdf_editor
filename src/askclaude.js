// Menyusun gambar perbandingan (asli vs hasil edit) + prompt untuk ditempel ke Claude oleh pengguna.
export const SIM_THRESHOLD = 95; // persen kemiripan bentuk di bawah ini = tawarkan bantuan Claude

const SCALE = 4;

/** Render kotak (koordinat PDF) dari halaman pada skala tinggi. */
async function renderRegion(pdfPage, box) {
  const vp = pdfPage.getViewport({ scale: SCALE });
  const pts = [[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]].map(([x, y]) => vp.convertToViewportPoint(x, y));
  const left = Math.floor(Math.min(...pts.map((p) => p[0]))), top = Math.floor(Math.min(...pts.map((p) => p[1])));
  const w = Math.ceil(Math.max(...pts.map((p) => p[0]))) - left, h = Math.ceil(Math.max(...pts.map((p) => p[1]))) - top;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.min(w, 3000)); c.height = Math.max(1, Math.min(h, 800));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await pdfPage.render({ canvasContext: ctx, viewport: vp, transform: [1, 0, 0, 1, -left, -top] }).promise;
  return c;
}

/** Render teks dengan font yang dipakai (sama dengan pratinjau/ekspor). */
function renderText(str, family, px, color, bg, lh, tr = 0) {
  const lines = str.split('\n');
  const m = document.createElement('canvas').getContext('2d');
  m.font = `${px}px ${family}`;
  if (tr) m.letterSpacing = (tr / 1000) * px + 'px';
  const w = Math.ceil(Math.max(...lines.map((l) => m.measureText(l).width))) + 2 * 14;
  const lineH = lh || px * 1.25;
  const h = Math.ceil(lineH * lines.length + px * 0.5);
  const c = document.createElement('canvas');
  c.width = Math.max(40, Math.min(w, 3000)); c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = `rgb(${bg.join(',')})`; ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = `rgb(${color.join(',')})`; ctx.font = `${px}px ${family}`; ctx.textBaseline = 'alphabetic';
  if (tr) ctx.letterSpacing = (tr / 1000) * px + 'px';
  lines.forEach((l, i) => ctx.fillText(l, 14, px * 0.95 + i * lineH));
  return c;
}

/** Gambar: [ASLI] / [FONT SEKARANG, teks asli] / [HASIL EDIT]. */
export async function buildComparisonImage({ pdfPage, t, family }) {
  const o = t.orig;
  const pad = 3;
  const crop = await renderRegion(pdfPage, { x0: o.x - pad, x1: o.x + o.w + pad, y0: o.y + o.descent * o.fs - pad, y1: o.y + o.ascent * o.fs + pad });
  const px = o.fs * SCALE;
  const panels = [
    { label: 'ASLI (dari PDF)', c: crop },
    { label: 'FONT YANG DIPAKAI SEKARANG, teks yang sama dengan aslinya', c: renderText(o.str, family, px, t.origColor || t.color, t.bg, 0, o.tr || 0) },
  ];
  if (t.str !== o.str) panels.push({ label: 'HASIL EDIT (ukuran sekarang)', c: renderText(t.str, family, t.fs * SCALE, t.color, t.bg, t.lh ? t.lh * SCALE : 0, t.tr || 0) });

  const labelH = 34, gap = 22, margin = 24;
  const W = Math.max(...panels.map((p) => p.c.width)) + margin * 2;
  const H = panels.reduce((s, p) => s + labelH + p.c.height + gap, margin);
  const out = document.createElement('canvas');
  out.width = Math.max(W, 520); out.height = H;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, out.width, out.height);
  let y = margin / 2;
  for (const p of panels) {
    ctx.fillStyle = '#374151'; ctx.font = 'bold 18px system-ui, sans-serif'; ctx.textBaseline = 'top';
    ctx.fillText(p.label, margin, y + 6);
    y += labelH;
    ctx.drawImage(p.c, margin, y);
    ctx.strokeStyle = '#9ca3af'; ctx.lineWidth = 1; ctx.strokeRect(margin - 0.5, y - 0.5, p.c.width + 1, p.c.height + 1);
    y += p.c.height + gap;
  }
  const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
  return { blob, url: URL.createObjectURL(blob), w: out.width, h: out.height };
}

export function buildPrompt(row, t) {
  const o = t.orig, m = row.m;
  const metr = [];
  if (row.sim != null) metr.push(`kemiripan bentuk huruf ${row.sim}%`);
  if (m && !m.skipped) {
    const dw = Math.round((m.widthRatio * t.fs / o.fs - 1) * 100);
    const wr = Math.round((m.weightRatio - 1) * 100);
    metr.push(`lebar ${dw >= 0 ? '+' : ''}${dw}% dari aslinya`, `ketebalan goresan ${wr >= 0 ? '+' : ''}${wr}% dari aslinya`);
  }
  const clip = (s) => (s.length > 120 ? s.slice(0, 120) + '…' : s);
  return [
    'Saya mengedit teks di sebuah PDF memakai editor PDF berbasis browser. Tujuan saya: hasil edit harus terlihat 100% SAMA dengan aslinya (jenis font, ukuran, ketebalan, dan jarak huruf), sehingga tidak ketahuan diganti.',
    'Gambar terlampir berisi: (1) teks ASLI di PDF, (2) font yang saya pakai sekarang untuk teks yang sama, dan bila ada (3) hasil edit saya.',
    '',
    `Teks: "${clip(o.str)}"`,
    `Font asli di PDF: ${o.font.realName} (${o.font.type || 'tipe tidak diketahui'}, ${o.font.embedded ? 'ter-embed' : 'tidak ter-embed'}), ukuran ${Math.round(o.fs * 10) / 10} pt`,
    `Font yang saya pakai sekarang: ${row.using}, ukuran ${Math.round(t.fs * 10) / 10} pt`,
    ...(o.tr ? [`Teks asli ber-jarak huruf (tracking) ≈ ${o.tr} (1/1000 em); jarak huruf di editor sekarang ${Math.round(t.tr || 0)}`] : []),
    `Hasil pengukuran otomatis editor: ${metr.join('; ') || 'tidak tersedia'} (target kemiripan bentuk ≥ ${SIM_THRESHOLD}%)`,
    '',
    `Pengaturan yang tersedia di editor saya: pilih font (Helvetica/Arial, Times, Courier, atau font bawaan seperti Roboto, Open Sans, Lato, Montserrat, Poppins, Inter, Carlito, Caladea, Gelasio, EB Garamond, Libre Baskerville, Lora, PT Serif, Crimson Text, dll.), unggah file font sendiri (.ttf/.otf/.woff), ukuran (pt), tebal, miring, warna, dan jarak antar huruf (tracking, satuan 1/1000 em seperti di InDesign: positif = renggang, negatif = rapat; sekarang ${t.tr || 0}). Editor tidak punya kerning per pasangan huruf.`,
    '',
    'Mohon beri SOLUSI KONKRET langkah demi langkah agar hasilnya menjadi 100% sama:',
    '1. Identifikasi font asli yang paling mungkin (nama persis + varian/weight), dan jelaskan perbedaan yang terlihat di gambar (keluarga font, ukuran, ketebalan, miring, jarak huruf).',
    '2. Kalau font aslinya bisa didapat (gratis atau berbayar), sebutkan dari mana mendapatkan file .ttf/.otf-nya agar bisa saya unggah ke editor; sebutkan juga bila font itu berlisensi komersial.',
    '3. Kalau tidak bisa didapat, sebutkan font pengganti paling mirip yang ada di daftar editor saya (atau yang tersedia gratis di Google Fonts) beserta ukuran (pt) dan ketebalan yang tepat agar lebarnya sama dengan aslinya.',
    '4. Beri tahu apa yang masih mustahil disamakan dengan pengaturan editor saya, dan alternatifnya.',
  ].join('\n');
}

export const claudeUrl = (prompt) => 'https://claude.ai/new?q=' + encodeURIComponent(prompt);
