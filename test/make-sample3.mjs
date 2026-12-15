// Serif miring dengan nama font tak dikenal (meniru PDF yang fontnya tak bisa dikenali lewat nama)
import { PDFDocument } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fs from 'node:fs';
const doc = await PDFDocument.create();
doc.registerFontkit(fontkit);
const page = doc.addPage([420, 200]);
const f = await doc.embedFont(fs.readFileSync('node_modules/@fontsource/crimson-text/files/crimson-text-latin-400-italic.woff'), { subset: true, customName: 'AdvP4C4E74' });
page.drawText('The 4-Hour Workweek', { x: 40, y: 120, size: 28, font: f });
fs.writeFileSync(process.argv[2], await doc.save());
