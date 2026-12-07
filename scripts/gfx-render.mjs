/**
 * Headless render of the toolkit's own sample scene. No model call.
 *
 *   npx tsx scripts/gfx-render.mjs
 *
 * Writes a PNG under /opt/cursor/artifacts when that directory exists, and also
 * under scripts/screens/gfx-sample.png. Prints the kit's luminance report.
 * A blank frame is a failure. This is not a live Grok build.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildArtifactDoc } from '../src/client/engine/components.tsx';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const code = readFileSync(join(root, 'src/client/engine/gfx/sample-scene.js'), 'utf8');
const doc = buildArtifactDoc(code, { profile: 'gfx', recipe: 'city_street' });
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
  await page.setContent(parent, { waitUntil: 'domcontentloaded' });
  await page.locator('#f').evaluate((frame, html) => { frame.srcdoc = html; }, doc);
  await page.waitForFunction(() => window.__ready === 1, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  const sceneFrame = page.frames().find((f) => f !== page.mainFrame());
  if (!sceneFrame) throw new Error('scene iframe was not created');
  const captured = await sceneFrame.evaluate(() => {
    const stage = window.__gfxStage;
    if (!stage || typeof stage.capture !== 'function') return { missing: true };
    try { return stage.capture(); } catch (err) { return { threw: String(err && err.message || err) }; }
  });
  if (!captured || captured.missing || captured.threw) {
    throw new Error('capture did not run: ' + JSON.stringify(captured));
  }
  await page.waitForFunction(() => window.__report, null, { timeout: 5000 });
  const report = await page.evaluate(() => window.__report);
  await page.locator('#f').screenshot({ path: png });
  const artifactDir = '/opt/cursor/artifacts';
  try {
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(join(artifactDir, 'gfx-city-sample.png'), readFileSync(png));
  } catch { /* artifacts dir is optional */ }
  const summary = { mean: report.mean, frameMs: report.frameMs, webgl: report.webgl, errors: report.errors, degraded: report.degraded, width: report.width, height: report.height };
  writeFileSync(join(outDir, 'gfx-sample.json'), JSON.stringify({ summary, logs: logs.slice(0, 40) }, null, 2));
  console.log(JSON.stringify(summary));
  console.log(`saved ${png}`);
  if (!report.webgl || !(report.mean > 0.05) || (report.errors && report.errors.length)) {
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
}
process.exit(failed ? 1 : 0);
