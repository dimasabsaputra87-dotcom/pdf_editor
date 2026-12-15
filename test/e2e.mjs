import { createRequire } from 'node:module';
const require = createRequire(process.env.PW_ROOT + '/');
const { chromium } = require('playwright');
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const sample = process.argv[2];
const out = process.argv[3] || 'out';
const srv = spawn('npx', ['vite', 'preview', '--bypass-lock', '--port', '4173', '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));
const browser = await chromium.launch({ executablePath: process.env.PW_BIN || undefined });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log('[console]', m.type(), m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
try {
  await page.goto('http://localhost:4173/');
  await page.setInputFiles('#file-pdf', sample);
  await page.waitForSelector('.txt', { timeout: 15000 });
  await page.waitForTimeout(800);
  const items = await page.evaluate(() => window.__S.pages[0].texts.map((t) => ({ s: t.str, f: t.orig.font })));
  console.log('ITEMS', JSON.stringify(items, null, 1));
  console.log('IMAGES', await page.evaluate(() => JSON.stringify(window.__S.pages[0].images.map(i => i.orig))));
  await page.screenshot({ path: out + '-1.png' });
  // edit teks kedua
  const target = page.locator('.txt', { hasText: 'Halo dunia' });
  await target.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' DIEDIT');
  await page.waitForTimeout(200);
  await page.screenshot({ path: out + '-2.png' });
  // ubah judul: pilih lalu ganti font & size via panel
  await page.locator('.txt', { hasText: 'Invoice' }).dblclick();
  await page.selectOption('#p-family', 'serif');
  await page.fill('#p-size', '30'); await page.press('#p-size', 'Tab');
  // gambar: pilih dan geser, ganti
  const box = await page.locator('.imgbox').first().boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20); await page.mouse.down(); await page.mouse.move(box.x + 220, box.y + 20, { steps: 5 }); await page.mouse.up();
  await page.waitForTimeout(500);
  await page.screenshot({ path: out + '-3.png' });
  const dl = page.waitForEvent('download');
  await page.click('#btn-save');
  const d = await dl;
  await d.saveAs(out + '-edited.pdf');
  console.log('SAVED', fs.statSync(out + '-edited.pdf').size, await page.textContent('#status'));
} catch (e) { console.log('FAIL', e); await page.screenshot({ path: out + '-fail.png' }); }
await browser.close(); srv.kill();
