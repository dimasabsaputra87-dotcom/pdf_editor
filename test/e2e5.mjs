import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PW_ROOT + '/')('playwright');
import { spawn } from 'node:child_process';
const [sample, out] = process.argv.slice(2);
const srv = spawn('npx', ['vite', 'preview', '--bypass-lock', '--port', '4178', '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 5000));
const b = await chromium.launch({ executablePath: process.env.PW_BIN || undefined });
const p = await b.newPage({ viewport: { width: 1300, height: 800 } });
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
await p.goto('http://localhost:4178/');
await p.setInputFiles('#file-pdf', sample);
await p.waitForSelector('.txt'); await p.waitForTimeout(1200);
const node = p.locator('.txt').nth(1);
const bb = await node.boundingBox();
// 1) klik biasa: hanya memilih, belum mengedit
await p.mouse.click(bb.x + 20, bb.y + bb.height / 2);
console.log('1 editable=', await node.evaluate((n) => n.isContentEditable), 'bar=', (await p.locator('.fbar').innerText()).replace(/\n/g, ' | '));
await p.screenshot({ path: out + '-1.png' });
// 2) seret memilih "dunia" (sebagian)
await p.mouse.move(bb.x + 62, bb.y + bb.height / 2); await p.mouse.down(); await p.mouse.move(bb.x + 105, bb.y + bb.height / 2, { steps: 6 }); await p.mouse.up();
await p.waitForTimeout(200);
console.log('2 selection=', JSON.stringify(await p.evaluate(() => window.__S.textSel)), 'bar=', (await p.locator('.fbar').innerText()).replace(/\n/g, ' | '));
// 3) tombol Edit bagian terpilih -> ketik menggantikan hanya bagian itu
await p.locator('.fbar [data-act=edit]').click();
await p.keyboard.type('KAWAN');
console.log('3 str=', await p.evaluate(() => window.__S.pages[0].texts.find((t) => t.str.includes('KAWAN'))?.str));
console.log('3 bar=', (await p.locator('.fbar').innerText()).replace(/\n/g, ' | '));
await p.screenshot({ path: out + '-3.png' });
await p.locator('.fbar [data-act=done]').click();
console.log('4 editable=', await node.evaluate((n) => n.isContentEditable));
// 5) Enter pada teks terpilih -> mulai edit
await p.mouse.click(bb.x + 20, bb.y - 60 + 1);
await p.locator('.txt', { hasText: 'Invoice' }).click(); await p.keyboard.press('Enter');
console.log('5 editing=', await p.evaluate(() => document.activeElement.classList.contains('txt')));
await b.close(); srv.kill();
