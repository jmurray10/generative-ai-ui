/**
 * Live routing check for the graphics scene lane.
 *
 *   npx tsx scripts/gfx-live.ts
 *
 * Calls TypeSafe Jev (TYPESAFE_API_KEY) on scripts/gfx-cases.json and scores the
 * tune split. Held-out cases are printed only with --heldout and never change
 * the exit code. This does not call Grok and it does not build a scene.
 *
 * Exit 0: tune split matched.
 * Exit 1: tune split missed.
 * Exit 2: TYPESAFE_API_KEY is unset. That is pending, not a pass.
 *
 * Grok scene builds are a different command and currently pending credits:
 *   npx tsx scripts/gfx-live.ts --build
 * A 402 is reported as pending. This script never treats a stub, a cache, or a
 * replay as a live Grok build.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { askJev } from '../src/server/jev/client.ts';
import { routeToolbox, type Answers } from '../src/server/jev/policy.ts';
import { JEV_MODEL, Q, REGISTRY_NAMES } from '../src/server/jev/router.questions.ts';
import type { Decision } from '../src/shared/toolbox.ts';
import { xaiKey } from '../src/server/config.ts';
import { GrokGenerator } from '../src/server/grok.ts';

interface Item {
  id: string;
  prompt: string;
  expect: string;
  lane?: string;
  recipe?: string;
  answered?: boolean;
  split: 'tune' | 'heldout';
  note?: string;
}

const args = process.argv.slice(2);
const heldout = args.includes('--heldout');
const build = args.includes('--build');

function laneOf(d: Decision): string {
  return d.kind === 'route' ? d.renderMode : d.kind === 'ask' ? 'ask' : `hold:${d.reason}`;
}

function matches(it: Item, d: Decision): boolean {
  if (it.expect.startsWith('hold:')) return d.kind === 'hold' && `hold:${d.reason}` === it.expect;
  if (it.expect === 'ask') return d.kind === 'ask';
  if (d.kind !== 'route') return false;
  if (it.lane && d.renderMode !== it.lane) return false;
  if (it.recipe && d.renderMode === 'graphics_scene' && d.recipe !== it.recipe) return false;
  return true;
}

async function routeCases(): Promise<number> {
  if (!process.env.TYPESAFE_API_KEY?.trim()) {
    console.log('Jev routing: PENDING (TYPESAFE_API_KEY is not set). Not a pass.');
    return 2;
  }
  const data = JSON.parse(readFileSync(new URL('./gfx-cases.json', import.meta.url), 'utf8')) as { items: Item[] };
  const model = process.env.TYPESAFE_DEFAULT_MODEL?.trim() || JEV_MODEL;
  const qHash = createHash('sha256').update(JSON.stringify({ model, Q, REGISTRY_NAMES })).digest('hex').slice(0, 12);
  console.log(`Jev ${model} questions ${qHash}`);
  const splits = heldout ? ['tune', 'heldout'] as const : ['tune'] as const;
  let tuneMiss = 0;
  for (const split of splits) {
    const items = data.items.filter((it) => it.split === split);
    let ok = 0;
    for (const it of items) {
      let answers: Answers | null = null;
      let error: string | undefined;
      try {
        const result = await askJev(it.prompt, { ...process.env, TYPESAFE_TIMEOUT_MS: '15000' });
        answers = result.answers;
      } catch (err) {
        error = (err as Error).message;
      }
      const d = routeToolbox(answers, error ? new Error(error) : undefined, { answered: !!it.answered });
      const pass = !error && matches(it, d);
      if (pass) ok += 1;
      else if (split === 'tune') tuneMiss += 1;
      const got = error ? `error ${error}` : laneOf(d);
      const recipe = d.kind === 'route' && d.renderMode === 'graphics_scene' ? ` ${d.recipe}` : '';
      console.log(`${pass ? ' ok ' : 'MISS'} ${it.id.padEnd(6)} ${got}${recipe}  want ${it.expect}${it.lane ? ' ' + it.lane : ''}${it.recipe ? ' ' + it.recipe : ''}`);
    }
    console.log(`== ${split}: ${ok}/${items.length}`);
  }
  return tuneMiss === 0 ? 0 : 1;
}

async function sceneBuild(): Promise<number> {
  if (!xaiKey()) {
    console.log('Grok scene build: PENDING (XAI_API_KEY is not set). Not a pass.');
    return 2;
  }
  console.log('Grok scene build: one live generateScene call. A 402 is pending credits, not a fabricated scene.');
  try {
    const gen = new GrokGenerator();
    const spec = await gen.generate('A short city block at dusk, wet asphalt, brick buildings', { lane: 'graphics_scene', recipe: 'city_street' });
    const code = String(spec.tree[0]?.props && (spec.tree[0].props as { code?: string }).code || '');
    const degraded = spec.tree[0]?.id === 'fallback-card' || !code.includes('genui/gfx');
    if (degraded) {
      console.log('Grok scene build: the call returned the fallback card. If the API said 402, credits are pending. This is not a live scene.');
      return 3;
    }
    console.log(`Grok scene build: received a scene titled "${spec.title ?? ''}" (${code.length} chars).`);
    return 0;
  } catch (err) {
    const message = (err as Error).message || String(err);
    console.log(`Grok scene build: FAILED ${message.slice(0, 200)}`);
    if (/402|credit|spend/i.test(message)) {
      console.log('Grok scene build: PENDING credits. Not a pass.');
      return 3;
    }
    return 1;
  }
}

const routeCode = await routeCases();
if (build) {
  const buildCode = await sceneBuild();
  process.exit(routeCode === 0 ? buildCode : routeCode);
}
console.log('Grok scene build: PENDING (not run). No live Grok call was made.');
console.log('This environment has no XAI_API_KEY. A keyed call is also expected to return HTTP 402 until credits are available.');
console.log('When a key with credits is available: npx tsx scripts/gfx-live.ts --build');
console.log('Headless kit render (no model): npx tsx scripts/gfx-render.mjs');
process.exit(routeCode);
