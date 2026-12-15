// Teks serif kapital ber-letter-spacing (Tc), seperti "PRAISE FOR" pada buku
import { PDFDocument, rgb, setCharacterSpacing } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fs from 'node:fs';
const doc = await PDFDocument.create();
doc.registerFontkit(fontkit);
const page = doc.addPage([595, 842]);
const f = await doc.embedFont(fs.readFileSync('node_modules/@fontsource/crimson-text/files/crimson-text-latin-400-normal.woff'), { subset: true });
page.pushOperators(setCharacterSpacing(5.5));
page.drawText('PRAISE FOR', { x: 60, y: 760, size: 22, font: f });
page.pushOperators(setCharacterSpacing(0));
page.drawText('Teks biasa tanpa jarak huruf.', { x: 60, y: 720, size: 13, font: f });
fs.writeFileSync(process.argv[2], await doc.save());
