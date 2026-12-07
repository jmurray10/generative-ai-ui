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
if (!existsSync(join(root, 'assets/gfx/models/city/building-a.glb'))) {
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
const doc = buildArtifactDoc(code, { profile: 'gfx', recipe: 'city_street', gfxOrigin: origin });
const outDir = join(root, 'scripts/screens');
mkdirSync(outDir, { recursive: true });
const png = join(outDir, 'gfx-sample.png');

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
let failed = false;
try {
  for (let i = 0; i < 40; i++) {
    try {
      const probe = await fetch(`${origin}/models/city/building-a.glb`, { method: 'HEAD' });
      if (probe.ok) break;
    } catch { /* server still starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  await page.setContent(parent, { waitUntil: 'domcontentloaded' });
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
      try { return stage.capture(); } catch (err) { return { threw: String(err && err.message || err) }; }
    });
    if (captured && captured.catalogInstances >= 8 && !captured.threw) {
      report = captured;
      break;
    }
    await page.waitForTimeout(1000);
  }
  if (!report) throw new Error('catalog models did not appear in the frame');
  await page.locator('#f').screenshot({ path: png });
  const artifactDir = '/opt/cursor/artifacts';
  try {
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(join(artifactDir, 'gfx-city-sample.png'), readFileSync(png));
  } catch { /* artifacts dir is optional */ }
  const summary = { mean: report.mean, frameMs: report.frameMs, webgl: report.webgl, errors: report.errors, degraded: report.degraded, width: report.width, height: report.height, catalogInstances: report.catalogInstances, primitiveMeshes: report.primitiveMeshes, catalogReady: report.catalogReady };
  writeFileSync(join(outDir, 'gfx-sample.json'), JSON.stringify({ summary, logs: logs.slice(0, 40) }, null, 2));
  console.log(JSON.stringify(summary));
  console.log(`saved ${png}`);
  if (!report.webgl || !(report.mean > 0.05) || (report.errors && report.errors.length) || !(report.catalogInstances >= 8)) {
    console.error('sample frame failed the deterministic check');
    console.error(logs.slice(0, 20).join('\n'));
    failed = true;
  }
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
