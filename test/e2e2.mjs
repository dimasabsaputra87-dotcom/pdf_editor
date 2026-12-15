import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PW_ROOT + '/')('playwright');
import { spawn } from 'node:child_process';
const [sample, out] = process.argv.slice(2);
const srv = spawn('npx', ['vite', 'preview', '--bypass-lock', '--port', '4174', '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 5000));
const b = await chromium.launch({ executablePath: process.env.PW_BIN || undefined });
const p = await b.newPage({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
await p.goto('http://localhost:4174/');
await p.setInputFiles('#file-pdf', sample);
await p.waitForSelector('.txt'); await p.waitForTimeout(600);
// hapus baris Courier
await p.locator('.txt', { hasText: 'monospace' }).click(); await p.keyboard.press('Escape');
await p.click('#p-del');
// tambah teks baru
await p.click('#btn-add-text');
const box = await p.locator('.page').boundingBox();
await p.mouse.click(box.x + 150, box.y + 560);
await p.keyboard.type('Teks baru dari user');
await p.keyboard.press('Escape');
// tambah gambar
await p.setInputFiles('#file-image', process.argv[4]);
await p.waitForTimeout(400);
// hapus gambar asli lalu undo
await p.locator('.imgbox:not(.added)').first().click({ position: { x: 5, y: 5 } });
await p.waitForTimeout(500);
await p.click('#i-del'); await p.keyboard.press('Control+z');
await p.waitForTimeout(300);
console.log('undo restored image deleted=', await p.evaluate(() => window.__S.pages[0].images[0].deleted));
await p.screenshot({ path: out + '-A.png' });
const r = await p.evaluate(async () => { const x = await window.__save(); return { n: x.bytes.length, w: x.warnings }; });
const buf = await p.evaluate(async () => Array.from((await window.__save()).bytes));
(await import('node:fs')).writeFileSync(out + '-B.pdf', Buffer.from(buf));
console.log(JSON.stringify(r));
await b.close(); srv.kill();
