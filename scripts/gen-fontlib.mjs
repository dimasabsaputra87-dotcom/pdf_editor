// Menghasilkan src/fontlib.js: daftar font bawaan (fontsource) + URL woff2 (preview) & woff (ekspor PDF).
import fs from 'node:fs';
const FONTS = [
  // id, label, generik, regex nama (setelah lowercase & tanpa spasi)
  ['arimo', 'Arimo (≈ Arial/Helvetica)', 'sans'],
  ['tinos', 'Tinos (≈ Times New Roman)', 'serif'],
  ['cousine', 'Cousine (≈ Courier New)', 'mono'],
  ['carlito', 'Carlito (= Calibri)', 'sans', /calibri|carlito/],
  ['caladea', 'Caladea (= Cambria)', 'serif', /cambria|caladea/],
  ['gelasio', 'Gelasio (= Georgia)', 'serif', /georgia|gelasio/],
  ['roboto', 'Roboto', 'sans', /^roboto(?!mono|slab|cond|serif)/],
  ['open-sans', 'Open Sans', 'sans', /opensans/],
  ['lato', 'Lato', 'sans', /^lato/],
  ['montserrat', 'Montserrat', 'sans', /montserrat/],
  ['poppins', 'Poppins', 'sans', /poppins/],
  ['inter', 'Inter', 'sans', /^inter(?![a-z])/],
  ['noto-sans', 'Noto Sans', 'sans', /^notosans(?!mono|cjk|jp|kr|sc|tc)/],
  ['source-sans-3', 'Source Sans', 'sans', /sourcesans/],
  ['nunito', 'Nunito', 'sans', /nunito/],
  ['raleway', 'Raleway', 'sans', /raleway/],
  ['merriweather', 'Merriweather', 'serif', /merriweather/],
  ['playfair-display', 'Playfair Display', 'serif', /playfair/],
  ['eb-garamond', 'EB Garamond', 'serif', /garamond/],
  ['libre-baskerville', 'Libre Baskerville', 'serif', /baskerville/],
  ['lora', 'Lora', 'serif', /^lora/],
  ['pt-serif', 'PT Serif', 'serif', /ptserif/],
  ['source-serif-4', 'Source Serif', 'serif', /sourceserif/],
  ['crimson-text', 'Crimson Text', 'serif', /crimson/],
  ['fira-sans', 'Fira Sans', 'sans', /firasans/],
  ['work-sans', 'Work Sans', 'sans', /worksans/],
  ['pt-sans', 'PT Sans', 'sans', /ptsans/],
];
let out = '// DIHASILKAN oleh scripts/gen-fontlib.mjs — jangan diedit manual\n';
const entries = [];
for (const [id, label, generic, re] of FONTS) {
  const v = id.replace(/-/g, '_');
  const variants = [];
  for (const w of [400, 700]) for (const st of ['normal', 'italic']) {
    const base = `@fontsource/${id}/files/${id}-latin-${w}-${st}`;
    if (!fs.existsSync(`node_modules/${base}.woff2`) || !fs.existsSync(`node_modules/${base}.woff`)) continue;
    const k = `${v}_${w}_${st}`;
    out += `import ${k}_2 from '${base}.woff2?url';\nimport ${k}_1 from '${base}.woff?url';\n`;
    variants.push(`'${w}${st === 'italic' ? 'i' : 'n'}': { woff2: ${k}_2, woff: ${k}_1 }`);
  }
  entries.push(`  { id: '${id}', label: ${JSON.stringify(label)}, generic: '${generic}', match: ${re ? re.toString() : 'null'}, files: { ${variants.join(', ')} } },`);
}
out += `\nexport const LIB = [\n${entries.join('\n')}\n];\n`;
fs.writeFileSync('src/fontlib.js', out);
console.log('ok', entries.length);
