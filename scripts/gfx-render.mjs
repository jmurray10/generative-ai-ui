/**
 * Headless render of the toolkit's own sample scene. No model call.
 *
 *   npx tsx scripts/gfx-render.mjs
 *
 * Writes a PNG under /opt/cursor/artifacts when that directory exists, and also
 * under scripts/screens/gfx-sample.png. Prints the kit's luminance report.
 * A blank frame is a failure. This is not a live Grok build.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildArtifactDoc } from '../src/client/engine/components.tsx';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(join(root, 'assets/gfx/materials/brick/diff.jpg'))) {
  console.error('Catalog models are missing. Run: node scripts/gfx-fetch.mjs');
  process.exit(1);
}
const port = 8097;
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['scripts/gfx-static.mjs'], {
  cwd: root,
  env: { ...process.env, GFX_PORT: String(port) },
  stdio: 'ignore',
});
const code = readFileSync(join(root, 'src/client/engine/gfx/sample-scene.js'), 'utf8');
const outDir = join(root, 'scripts/screens');
mkdirSync(outDir, { recursive: true });
const shots = [
  { seed: 1, file: 'gfx-sample.png', artifact: 'gfx-city-sample.png' },
  { seed: 90210, file: 'gfx-city-alt.png', artifact: 'gfx-city-alt.png' },
];

const parent = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#100e0c}</style></head>
<body><iframe id="f" sandbox="allow-scripts allow-pointer-lock" style="width:1280px;height:720px;border:0"></iframe>
<script>window.addEventListener('message',function(e){if(!e.data)return;if(e.data.__gfxReady)window.__ready=1;if(e.data.__gfxReport)window.__report=e.data.__gfxReport;});</script></body></html>`;

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const logs = [];
page.on('console', (msg) => logs.push(msg.text().slice(0, 300)));
page.on('pageerror', (err) => logs.push(String(err).slice(0, 300)));
page.on('response', (res) => { if (res.status() >= 400) logs.push(res.status() + ' ' + res.url().slice(0, 180)); });
let failed = false;
try {
  for (let i = 0; i < 40; i++) {
    try {
      const probe = await fetch(`${origin}/materials/brick/diff.jpg`, { method: 'HEAD' });
      if (probe.ok) break;
    } catch { /* server still starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  await page.setContent(parent, { waitUntil: 'domcontentloaded' });
  const summaries = [];
  for (const shot of shots) {
    const doc = buildArtifactDoc(code, { profile: 'gfx', recipe: 'city_street', gfxOrigin: origin, seed: shot.seed });
    await page.evaluate(() => { window.__ready = 0; });
    await page.locator('#f').evaluate((frame, html) => { frame.srcdoc = html; }, doc);
    await page.waitForFunction(() => window.__ready === 1, null, { timeout: 90000 });
    const sceneFrame = page.frames().find((f) => f !== page.mainFrame());
    if (!sceneFrame) throw new Error('scene iframe was not created');
    let report = null;
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      const captured = await sceneFrame.evaluate(() => {
        const stage = window.__gfxStage;
        if (!stage || typeof stage.capture !== 'function') return { missing: true };
        try {
          const shot = stage.capture();
          shot.streetFar = stage.streetFar || 0;
          return shot;
        } catch (err) { return { threw: String(err && err.message || err) }; }
      });
      if (captured && captured.catalogInstances >= 8 && !captured.threw) {
        report = captured;
        break;
      }
      await page.waitForTimeout(1000);
    }
    if (!report) throw new Error('catalog models did not appear in the frame');
    const png = join(outDir, shot.file);
    const dataUrl = await sceneFrame.evaluate(() => {
      const canvas = document.querySelector('canvas');
      return canvas ? canvas.toDataURL('image/png') : '';
    });
    const comma = dataUrl.indexOf(',');
    if (comma < 0) throw new Error('canvas capture returned no pixels');
    writeFileSync(png, Buffer.from(dataUrl.slice(comma + 1), 'base64'));
    const artifactDir = '/opt/cursor/artifacts';
    try {
      mkdirSync(artifactDir, { recursive: true });
      writeFileSync(join(artifactDir, shot.artifact), readFileSync(png));
    } catch { /* artifacts dir is optional */ }
    const summary = { seed: shot.seed, streetFar: report.streetFar, mean: report.mean, frameMs: report.frameMs, webgl: report.webgl, errors: report.errors, degraded: report.degraded, width: report.width, height: report.height, catalogInstances: report.catalogInstances, primitiveMeshes: report.primitiveMeshes, catalogReady: report.catalogReady };
    summaries.push(summary);
    console.log(JSON.stringify(summary));
    console.log(`saved ${png}`);
    if (!report.webgl || !(report.mean > 0.05) || (report.errors && report.errors.length) || !(report.catalogInstances >= 8)) {
      console.error('sample frame failed the deterministic check');
      console.error(logs.slice(0, 20).join('\n'));
      failed = true;
    }
  }
  if (summaries.length === 2 && summaries[0].streetFar === summaries[1].streetFar) {
    console.error('two seeds produced the same street length');
    failed = true;
  }
  writeFileSync(join(outDir, 'gfx-sample.json'), JSON.stringify({ summaries, logs: logs.slice(0, 40) }, null, 2));
} catch (err) {
  console.error(String(err).slice(0, 500));
  console.error(logs.slice(0, 30).join('\n'));
  try { await page.screenshot({ path: join(outDir, 'gfx-sample-fail.png') }); } catch { /* no page */ }
  failed = true;
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
