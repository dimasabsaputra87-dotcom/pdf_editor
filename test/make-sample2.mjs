// PDF dengan font TrueType ter-embed (subset) -> uji reuse font asli
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fs from 'node:fs';
const doc = await PDFDocument.create();
doc.registerFontkit(fontkit);
const page = doc.addPage([595, 842]);
const reg = await doc.embedFont(fs.readFileSync('node_modules/@fontsource/roboto/files/roboto-latin-400-normal.woff'), { subset: true });
const bold = await doc.embedFont(fs.readFileSync('node_modules/@fontsource/roboto/files/roboto-latin-700-normal.woff'), { subset: true });
const car = await doc.embedFont(fs.readFileSync('node_modules/@fontsource/carlito/files/carlito-latin-400-normal.woff'), { subset: true });
page.drawText('Laporan Keuangan 2026', { x: 60, y: 760, size: 26, font: bold, color: rgb(0.1, 0.2, 0.5) });
page.drawText('Ini paragraf memakai Roboto yang ter-embed.', { x: 60, y: 720, size: 13, font: reg });
page.drawText('Total pendapatan: Rp 12.500.000', { x: 60, y: 690, size: 13, font: car });
fs.writeFileSync(process.argv[2], await doc.save());
