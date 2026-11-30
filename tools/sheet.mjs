// Combines screenshots into one contact sheet via a headless page (no image libraries needed).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2] || 'shots';
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png') && f !== 'sheet.png').sort();
const imgs = files.map((f) => `<figure><img src="data:image/png;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}"><figcaption>${f}</figcaption></figure>`).join('');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1600, height: 400 } });
await p.setContent(`<style>body{margin:0;background:#111;display:grid;grid-template-columns:1fr 1fr;gap:4px}img{width:100%;display:block}figure{margin:0;position:relative}figcaption{position:absolute;left:6px;top:4px;color:#fff;font:14px sans-serif;text-shadow:0 0 3px #000}</style>${imgs}`);
await p.screenshot({ path: path.join(dir, 'sheet.png'), fullPage: true });
await b.close();
console.log(files.join(' '));
