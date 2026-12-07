import assert from 'node:assert/strict';
import test from 'node:test';
import { critiqueFrame } from './critique.ts';
import { gfxOriginFromEnv, promptSeed, recipeFromRawSpec, sampleSceneSpec, specFromScenePayload, stampGraphicsProfile } from './gfx-stamp.ts';
import { judgeLuma, sanitizeGfxOrigin } from '../shared/gfx.ts';
import { validateSpec } from './validate.ts';

test('sanitizeGfxOrigin keeps one https origin and rejects breakouts', () => {
  assert.equal(sanitizeGfxOrigin('https://gfx.example.com'), 'https://gfx.example.com');
  assert.equal(sanitizeGfxOrigin('https://gfx.example.com/hdri/venice.hdr'), undefined);
  assert.equal(sanitizeGfxOrigin('https://gfx.example.com; script-src *'), undefined);
  assert.equal(sanitizeGfxOrigin('http://evil.example'), undefined);
  assert.equal(sanitizeGfxOrigin('http://127.0.0.1:8091'), 'http://127.0.0.1:8091');
  assert.equal(sanitizeGfxOrigin('https://user:pass@gfx.example.com'), undefined);
  assert.equal(sanitizeGfxOrigin('https://api.x.ai'), undefined);
  assert.equal(gfxOriginFromEnv({}), undefined);
  assert.equal(gfxOriginFromEnv({ GFX_ORIGIN: 'https://assets.example' }), 'https://assets.example');
});

test('stampGraphicsProfile adds the profile only on ReactArtifact and only the env origin', () => {
  const { spec } = validateSpec({ tree: [{ id: 'scene', type: 'ReactArtifact', props: { code: "import { createStage } from 'genui/gfx';", height: 100 } }] });
  const stamped = stampGraphicsProfile(spec, { recipe: 'landscape', gfxOrigin: 'https://gfx.example/hdri' });
  const props = stamped.tree[0].props as Record<string, unknown>;
  assert.equal(props.profile, 'gfx');
  assert.equal(props.recipe, 'landscape');
  assert.equal(props.gfxOrigin, undefined);
  const withOrigin = stampGraphicsProfile(spec, { recipe: 'city_street', gfxOrigin: 'https://gfx.example', seed: promptSeed('golden hour downtown') });
  assert.equal((withOrigin.tree[0].props as { gfxOrigin?: string }).gfxOrigin, 'https://gfx.example');
  const seeded = withOrigin.tree[0].props as { seed?: number };
  assert.equal(typeof seeded.seed, 'number');
  assert.notEqual(promptSeed('golden hour downtown'), promptSeed('rainy side street at noon'));
  const stripped = validateSpec(withOrigin);
  assert.equal((stripped.spec.tree[0].props as { seed?: number }).seed, undefined);
});

test('specFromScenePayload wraps one artifact and drops a model-supplied origin', () => {
  const { spec, warnings } = specFromScenePayload(
    { title: 'Dusk', design: { direction: 'blue hour', fonts: 'none', palette: ['#112233'], signature: 'wet road' }, code: "import { createStage } from 'genui/gfx';\nfunction App(){return null}" },
    'city_street',
    'not a url',
  );
  assert.equal(spec.tree.length, 1);
  assert.equal(spec.tree[0].type, 'ReactArtifact');
  assert.equal((spec.tree[0].props as { profile?: string }).profile, 'gfx');
  assert.equal((spec.tree[0].props as { gfxOrigin?: string }).gfxOrigin, undefined);
  assert.equal(warnings.some((w) => /genui\/gfx/.test(w)), false);
});

test('a raw spec remembers a stamped recipe and ignores a forged origin', () => {
  assert.equal(recipeFromRawSpec({ tree: [{ type: 'ReactArtifact', props: { profile: 'gfx', recipe: 'space', gfxOrigin: 'https://evil.example' } }] }), 'space');
  assert.equal(recipeFromRawSpec({ tree: [{ type: 'Card' }] }), undefined);
});

test('the offline sample is a stamped graphics scene', () => {
  const spec = sampleSceneSpec('city_street', 'https://gfx.example');
  const props = spec.tree[0].props as { profile?: string; code?: string; gfxOrigin?: string };
  assert.equal(props.profile, 'gfx');
  assert.equal(props.gfxOrigin, 'https://gfx.example');
  assert.match(props.code ?? '', /createStage/);
  assert.match(props.code ?? '', /genui\/gfx/);
});

test('judgeLuma tunes a dark frame once and then stops', () => {
  const bins = new Array(16).fill(0);
  bins[1] = 1;
  const first = judgeLuma({ bins, mean: 0.08, webgl: true, frameMs: 12, errors: [] }, 0);
  assert.equal(first.status, 'tune');
  assert.ok(first.fixes.some((f) => f.action === 'set_exposure'));
  const second = judgeLuma({ bins, mean: 0.08, webgl: true, frameMs: 12, errors: [] }, 1);
  assert.equal(second.status, 'needs_human');
});

test('judgeLuma passes a mid frame and degrades without WebGL', () => {
  const bins = new Array(16).fill(0);
  bins[4] = 0.2;
  bins[6] = 0.5;
  bins[8] = 0.3;
  const ok = judgeLuma({ bins, mean: 0.4, webgl: true, frameMs: 12, errors: [] }, 0);
  assert.equal(ok.status, 'pass');
  const noGl = judgeLuma({ bins, mean: 0.4, webgl: false }, 0);
  assert.equal(noGl.status, 'degraded');
});

test('critiqueFrame does not call a vision model unless GFX_CRITIQUE=live', async () => {
  const bins = new Array(16).fill(0);
  bins[4] = 0.2;
  bins[6] = 0.5;
  bins[8] = 0.3;
  const out = await critiqueFrame({ report: { bins, mean: 0.4, webgl: true, frameMs: 10, errors: [], jpeg: 'abc' }, pass: 0 }, {});
  assert.equal(out.status, 'pass');
  assert.equal(out.vision.ran, false);
  assert.match(out.vision.reason ?? '', /XAI_API_KEY/);
  assert.equal((await import('./critique.ts')).visionMode({}), 'no-key');
  assert.equal((await import('./critique.ts')).visionMode({ GFX_CRITIQUE: 'off', XAI_API_KEY: 'k' }), 'off');
  assert.equal((await import('./critique.ts')).visionMode({ XAI_API_KEY: 'k' }), 'on');
});

test('a catalog scene of primitives is rejected even when the frame is bright', () => {
  const bins = new Array(16).fill(0);
  bins[4] = 0.2;
  bins[6] = 0.5;
  bins[8] = 0.3;
  const d = judgeLuma({ bins, mean: 0.4, webgl: true, frameMs: 12, errors: [], catalogReady: true, catalogInstances: 0, primitiveMeshes: 12 }, 0);
  assert.equal(d.status, 'needs_human');
  assert.match(d.notes.join(' '), /primitives/);
});
