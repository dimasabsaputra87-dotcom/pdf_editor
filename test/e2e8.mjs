import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PW_ROOT + '/')('playwright');
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const [sample, out] = process.argv.slice(2);
const srv = spawn('npx', ['vite', 'preview', '--bypass-lock', '--port', '4181', '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 5000));
const b = await chromium.launch({ executablePath: process.env.PW_BIN || undefined });
const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true });
const p = await ctx.newPage();
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
await p.goto('http://localhost:4181/');
await p.setInputFiles('#file-pdf', sample);
await p.waitForSelector('.txt'); await p.waitForTimeout(1200);
await p.locator('.txt', { hasText: 'Halo dunia' }).dblclick(); await p.keyboard.press('End'); await p.keyboard.type(' (revisi)'); await p.keyboard.press('Escape');
await p.locator('.txt', { hasText: 'Halo dunia' }).click();
await p.selectOption('#p-family', 'serif'); await p.fill('#p-size', '14'); await p.press('#p-size', 'Tab');
await p.click('#btn-check'); await p.waitForTimeout(800);
console.log('tombol ask:', await p.locator('button[data-ask]').count());
await p.locator('button[data-ask]').first().click();
await p.waitForSelector('#ask .askimg img', { timeout: 15000 });
const prompt = await p.inputValue('#ask-prompt');
console.log('PROMPT:\n' + prompt);
await p.screenshot({ path: out + '-dlg.png' });
// salin gambar & prompt ke clipboard
await p.click('#ask [data-a=img]'); await p.waitForTimeout(300);
console.log('msg:', await p.textContent('#ask-msg'));
const clip = await p.evaluate(async () => { const items = await navigator.clipboard.read(); return items.map((i) => i.types.join(',')); });
console.log('clipboard types:', JSON.stringify(clip));
// simpan gambar untuk dilihat
const src = await p.evaluate(async () => { const r = await fetch(document.querySelector('#ask .askimg img').src); return Array.from(new Uint8Array(await r.arrayBuffer())); });
fs.writeFileSync(out + '-cmp.png', Buffer.from(src));
// tombol buka Claude: popup terbuka dengan URL berisi q=
const [pop] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null), p.click('#ask [data-a=open]')]);
console.log('popup url:', pop ? pop.url().slice(0, 70) + '…' : 'tidak ada');
await b.close(); srv.kill();
