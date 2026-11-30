// Screenshots of composed shots from the running dev server, using the installed Chrome with WebGPU.
// node tools/shot.mjs [url] [outDir] shot:time:s ...
import { chromium } from 'playwright';
import fs from 'node:fs';

const url = process.argv[2] || 'http://localhost:5199/';
const out = process.argv[3] || 'shots';
const specs = process.argv.slice(4).length ? process.argv.slice(4) : ['drone:0.08', 'chase:0.1', 'street:0.15', 'cockpit:0.2', 'rooftop:0.4', 'chase:0.75', 'drone:0.9'];
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto(url);
await page.waitForFunction(() => !!window.__city, null, { timeout: 30000 });
const done = await Promise.race([
  page.evaluate(() => window.__city.ready.then(() => true, (e) => 'ERR ' + e.message)),
  new Promise((r) => setTimeout(() => r('timeout'), 120000)),
]);
console.log('ready:', done);
if (done !== true) { console.log(logs.slice(-40).join('\n')); await browser.close(); process.exit(1); }
await page.addStyleTag({ content: '#loader{display:none!important}' });
const gpu = await page.evaluate(async () => { const a = await navigator.gpu.requestAdapter(); return a ? `${a.info.vendor} ${a.info.architecture} ${a.info.description}` : 'none'; });
console.log('adapter:', gpu);
for (const spec of specs) {
  const [shot, time, s, orbit] = spec.split(':');
  // orbit as yaw,dist,h e.g. chase:0.1::0.5,6,1.3 looks at the hero from 0.5 rad off its nose
  const ob = orbit ? orbit.split(',').map(Number) : null;
  const r = await page.evaluate((o) => window.__city.compose(o), {
    shot, time: Number(time), s: s ? Number(s) : null, at: 2,
    orbit: ob ? { yaw: ob[0], dist: ob[1], h: ob[2], look: ob[3] ?? 0.7, fov: ob[4] ?? 40 } : null,
  });
  await page.waitForTimeout(400);
  const file = `${out}/${shot}-${time}${s ? '-' + s : ''}${orbit ? '-o' + orbit.replace(/,/g, '_') : ''}.png`;
  await page.screenshot({ path: file });
  console.log(file, JSON.stringify(r));
}
// live fps over a few seconds of driving in director mode
await page.evaluate(() => { window.__city.resume(); });
await page.waitForTimeout(4000);
console.log('stats', JSON.stringify(await page.evaluate(() => window.__city.stats())));
console.log(logs.filter((l) => !l.includes('[city]') || true).slice(-25).join('\n'));
await browser.close();
