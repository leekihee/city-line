// Measures frame rate at a given resolution in director mode. node tools/perf.mjs [w] [h] [seconds]
// Env: BASE (server, default http://localhost:5199/), Q (query, e.g. q=ultra&weather=rain&time=0.85), SHOT (hold one camera, e.g. cockpit), S (start there).
import { chromium } from 'playwright';
const [w = 2560, h = 1440, secs = 12] = process.argv.slice(2).map(Number);
const headed = process.env.HEADED === '1';
const b = await chromium.launch({ channel: 'chrome', headless: !headed, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-frame-rate-limit', '--disable-gpu-vsync'] });
const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
await p.goto((process.env.BASE || 'http://localhost:5199/') + '?hud=0&perf=1&' + (process.env.Q || 'q=high'));
await p.waitForFunction(() => !!window.__city, null, { timeout: 30000 });
await p.evaluate(() => window.__city.ready);
// SHOT=cockpit holds one camera instead of letting the director cut between them
if (process.env.SHOT) {
  await p.evaluate(([shot, s]) => window.__city.compose({ shot, at: 0.5, s }), [process.env.SHOT, process.env.S ? Number(process.env.S) : null]);
  await p.evaluate(() => window.__city.resume());
} else await p.evaluate(() => window.__city.setDirector(true));
const samples = [];
for (let i = 0; i < secs; i++) {
  await p.waitForTimeout(1000);
  samples.push(await p.evaluate(() => ({ ...window.__city.stats(), shot: window.__city.info().shot, s: Math.round(window.__city.info().s) })));
}
console.log(samples.map((s) => `${s.fps}fps ${s.shot} s=${s.s} dc=${s.drawCalls} tri=${(s.triangles / 1e6).toFixed(2)}M`).join('\n'));
const f = samples.map((s) => s.fps).sort((a, b) => a - b);
console.log(`${w}x${h}: median ${f[Math.floor(f.length / 2)]} fps, min ${f[0]}`);
await b.close();
