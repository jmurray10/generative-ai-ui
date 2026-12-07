import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { artifactCsp, artifactFramePolicy } from './artifact-csp.ts';
import { buildArtifactDoc } from './components.tsx';
import { GFX_KIT_SOURCE } from './gfx/kit-source.ts';
import { rewriteGfxImport } from './gfx-doc.ts';

const BASELINE = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: https://unpkg.com https://cdn.tailwindcss.com https://esm.sh; style-src 'unsafe-inline' https://cdn.tailwindcss.com https://fonts.googleapis.com; img-src data: blob: https://unpkg.com https://cdn.tailwindcss.com https://esm.sh; font-src data: https://cdn.tailwindcss.com https://esm.sh https://fonts.gstatic.com; connect-src https://unpkg.com https://cdn.tailwindcss.com https://esm.sh https://api.open-meteo.com https://api.coingecko.com https://api.github.com; worker-src blob:; form-action 'none'; base-uri 'none'";

test('plain artifacts keep the historical CSP and sandbox', () => {
  assert.equal(artifactCsp(), BASELINE);
  const doc = buildArtifactDoc('function App(){ return <div>Hi</div>; }');
  assert.match(doc, new RegExp(BASELINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(doc, /allow-pointer-lock/);
  assert.doesNotMatch(doc, /gfx\.example/);
  assert.deepEqual(artifactFramePolicy(), { sandbox: 'allow-scripts', allow: 'autoplay; encrypted-media' });
  assert.equal(artifactFramePolicy('gfx').sandbox, 'allow-scripts allow-pointer-lock');
});

test('a graphics scene without an origin does not widen the CSP', () => {
  const doc = buildArtifactDoc("import { createStage } from 'genui/gfx';\nfunction App(){return null}", { profile: 'gfx', recipe: 'city_street' });
  const policy = doc.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
  assert.equal(policy, BASELINE);
  assert.match(doc, /createStage/);
  assert.match(doc, /three\/addons\//);
  assert.match(doc, /@pmndrs\/assets/);
  assert.doesNotMatch(policy, /script-src[^;]*gfx/);
});

test('a graphics scene adds exactly one origin to img-src and connect-src', () => {
  const doc = buildArtifactDoc('function App(){return null}', { profile: 'gfx', gfxOrigin: 'https://gfx.example', recipe: 'landscape' });
  const policy = doc.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
  assert.match(policy, /img-src [^;]*https:\/\/gfx\.example/);
  assert.match(policy, /connect-src [^;]*https:\/\/gfx\.example/);
  assert.doesNotMatch(policy, /script-src[^;]*https:\/\/gfx\.example/);
  assert.equal(policy.split('https://gfx.example').length - 1, 2);
  const rejected = buildArtifactDoc('function App(){return null}', { profile: 'gfx', gfxOrigin: 'https://gfx.example/secret' });
  assert.doesNotMatch(rejected, /gfx\.example/);
});

test('the inlined kit matches kit.js and the import rewrite is quote-safe', () => {
  const js = readFileSync(fileURLToPath(new URL('./gfx/kit.js', import.meta.url)), 'utf8');
  assert.equal(GFX_KIT_SOURCE, js);
  assert.match(js, /CC0/);
  assert.doesNotMatch(js, /new EXRLoader\(\)\.load|new RGBELoader\(\)\.load/);
  const rewritten = rewriteGfxImport('import { createStage } from "genui/gfx";\nimport x from \'genui/gfx\';', 'blob:null/kit');
  assert.equal(rewritten.includes('genui/gfx'), false);
  assert.match(rewritten, /blob:null\/kit/);
});

test('the kit catalog ids match catalog.json', () => {
  const js = readFileSync(fileURLToPath(new URL('./gfx/kit.js', import.meta.url)), 'utf8');
  const catalog = JSON.parse(readFileSync(fileURLToPath(new URL('../../../assets/gfx/catalog.json', import.meta.url)), 'utf8')) as { assets: { id: string; file?: string }[] };
  for (const asset of catalog.assets) {
    if (asset.file) assert.match(js, new RegExp(`${asset.id}: \\{ file: '${asset.file}'`));
    else assert.match(js, new RegExp(`'${asset.id}'`));
  }
});
