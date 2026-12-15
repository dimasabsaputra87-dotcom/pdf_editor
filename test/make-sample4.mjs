// Kalimat yang terpecah: dua potongan satu baris + paragraf dua baris
import { PDFDocument, StandardFonts } from 'pdf-lib';
import fs from 'node:fs';
const doc = await PDFDocument.create();
const page = doc.addPage([420, 300]);
const f = await doc.embedFont(StandardFonts.Helvetica);
const fb = await doc.embedFont(StandardFonts.HelveticaBold);
page.drawText('Ini adalah kalimat', { x: 40, y: 240, size: 14, font: f });
page.drawText('yang sebenarnya satu.', { x: 160, y: 240, size: 14, font: fb }); // beda font -> terbaca 2 item
page.drawText('Paragraf ini terbungkus di', { x: 40, y: 180, size: 12, font: f });
page.drawText('dua baris yang berbeda.', { x: 40, y: 162, size: 12, font: f });
fs.writeFileSync(process.argv[2], await doc.save());
