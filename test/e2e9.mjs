import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PW_ROOT + '/')('playwright');
import { spawn } from 'node:child_process';
const [sample] = process.argv.slice(2);
const srv = spawn('npx', ['vite', 'preview', '--bypass-lock', '--port', '4182', '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 5000));
const b = await chromium.launch({ executablePath: process.env.PW_BIN || undefined });
const p = await b.newPage({ viewport: { width: 1300, height: 900 } });
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
await p.goto('http://localhost:4182/');
await p.setInputFiles('#file-pdf', sample);
await p.waitForSelector('.txt'); await p.waitForTimeout(1500);
const rows = () => p.evaluate(() => (window.__S.report || []).map((r) => ({ s: r.str, lv: r.level, sim: r.sim, using: r.using, notes: r.notes.map((n) => n.text) })));
// A) huruf semua ada di subset: "Booooody" (seperti kasus pengguna)
await p.locator('.txt').first().dblclick(); await p.keyboard.press('End'); await p.keyboard.press('ArrowLeft'); await p.keyboard.type('ooo'); await p.keyboard.press('Escape');
await p.click('#btn-check'); await p.waitForTimeout(800);
console.log('A', JSON.stringify(await rows()));
// B) tambah huruf yang tak ada di subset ("Z")
await p.locator('.txt').first().dblclick(); await p.keyboard.press('End'); await p.keyboard.type('Z'); await p.keyboard.press('Escape');
await p.click('#btn-check'); await p.waitForTimeout(800);
console.log('B', JSON.stringify(await rows()));
await b.close(); srv.kill();
