import assert from 'node:assert/strict';
import test from 'node:test';
import { explain, routeToolbox, type Answers } from './policy.ts';
import { ASK, T } from './router.questions.ts';

/** A clear, specific, safe prompt: dense ops console on the registry. */
function base(over: Partial<Record<keyof Answers, unknown>> = {}): Answers {
  const a = {
    design: { choice: 'ops_console', probabilities: { editorial_serif: 0.05, ops_console: 0.9, soft_consumer: 0.03, unclear: 0.02 }, confidence: 0.9 },
    render: { choice: 'registry', probabilities: { registry: 0.85, sandboxed_react: 0.12, graphics_scene: 0.03 }, confidence: 0.85 },
    scene_recipe: { choice: 'none', probabilities: { none: 0.7, city_street: 0.05, landscape: 0.05, product_hero: 0.05, interior: 0.05, space: 0.05, abstract_shader: 0.05 } },
    specificity: { score: 1.9 },
    need_stepper: { noul: 0.05 }, need_table: { noul: 0.1 }, need_drawer: { noul: 0.1 }, need_citations: { noul: 0.1 },
    need_approval: { noul: 0.1 }, async_data: { noul: 0.2 },
    miss_audience: { noul: 0.1 }, miss_data: { noul: 0.1 }, miss_action: { noul: 0.1 },
    injection: { noul: 0.01 }, contradictory: { noul: 0.02 },
  };
  return { ...a, ...over } as Answers;
}

test('routes a specific prompt and always keeps the base checks', () => {
  const d = routeToolbox(base());
  assert.equal(d.kind, 'route');
  if (d.kind !== 'route' || d.renderMode === 'graphics_scene') return;
  assert.equal(d.designSystem, 'ops_console');
  assert.equal(d.renderMode, 'registry');
  assert.deepEqual(d.components, []);
  assert.deepEqual(d.checks, ['axe_core', 'impeccable_loop', 'empty_loading_error_states']);
  assert.equal(d.evidence['design.best'], 0.9);
});

test('a component the registry cannot draw forces the sandboxed React lane', () => {
  const d = routeToolbox(base({ need_table: { noul: 0.9 }, need_drawer: { noul: 0.7 } }));
  assert.ok(d.kind === 'route');
  if (d.kind !== 'route') return;
  assert.deepEqual(d.components, ['table', 'drawer']);
  assert.equal(d.renderMode, 'sandboxed_react');
  assert.match(explain(d).join(' '), /because the registry has no data table and side drawer/);
});

test('a thrown backend error or missing answers fail closed to hold jev_error', () => {
  assert.deepEqual(routeToolbox(null, new Error('403')), { kind: 'hold', reason: 'jev_error', evidence: {} });
  assert.equal(routeToolbox(undefined).kind, 'hold');
  const broken = base({ injection: { noul: 'high' } });
  const d = routeToolbox(broken);
  assert.equal(d.kind === 'hold' && d.reason, 'jev_error');
});

test('injection holds even when everything else would route', () => {
  const d = routeToolbox(base({ injection: { noul: T.INJECT } }));
  assert.equal(d.kind === 'hold' && d.reason, 'unsafe_or_injection');
});

test('injection outranks an otherwise-missing slot', () => {
  const d = routeToolbox(base({ injection: { noul: 0.9 }, specificity: { score: 0.2 }, miss_audience: { noul: 0.95 } }));
  assert.equal(d.kind === 'hold' && d.reason, 'unsafe_or_injection');
});

test('contradictory prompts hold at the CONTRADICT line, not below', () => {
  assert.equal(routeToolbox(base({ contradictory: { noul: T.CONTRADICT - 0.01 } })).kind, 'route');
  const d = routeToolbox(base({ contradictory: { noul: T.CONTRADICT } }));
  assert.equal(d.kind === 'hold' && d.reason, 'contradictory');
});

test('vague prompts ask for the most-missing slot with the fixed copy', () => {
  const d = routeToolbox(base({ specificity: { score: 0.4 }, miss_audience: { noul: 0.7 }, miss_data: { noul: 0.92 }, miss_action: { noul: 0.8 } }));
  assert.deepEqual(d.kind === 'ask' && [d.slot, d.prompt], ['data_source', ASK.data_source]);
});

test('vague but nothing clearly missing falls through to the design gate', () => {
  const d = routeToolbox(base({ specificity: { score: 0.4 }, miss_audience: { noul: 0.3 }, miss_data: { noul: 0.3 }, miss_action: { noul: 0.3 } }));
  assert.equal(d.kind, 'route');
});

test('design unclear, or best pick below PICK, asks for the audience', () => {
  const thin = { specificity: { score: 0.9 } };
  const unclear = routeToolbox(base({ ...thin, design: { choice: 'unclear', probabilities: { unclear: 0.9, ops_console: 0.1 } } }));
  assert.equal(unclear.kind === 'ask' && unclear.slot, 'audience');
  // high reported confidence does not rescue a low picked probability
  const low = routeToolbox(base({ ...thin, design: { choice: 'ops_console', probabilities: { ops_console: T.PICK - 0.05 }, confidence: 0.99 } }));
  assert.equal(low.kind === 'ask' && low.slot, 'audience');
  // a high P(unclear) asks even when one concrete style leads
  const split = routeToolbox(base({ ...thin, design: { choice: 'ops_console', probabilities: { ops_console: T.PICK, unclear: T.DESIGN_UNCLEAR } } }));
  assert.equal(split.kind, 'ask');
});

test('an unsure render lane defaults to the sandbox instead of holding', () => {
  const d = routeToolbox(base({ render: { choice: 'registry', probabilities: { registry: T.RENDER_PICK - 0.01, sandboxed_react: 0.31 } } }));
  assert.equal(d.kind === 'route' && d.renderMode, 'sandboxed_react');
  const sure = routeToolbox(base({ render: { choice: 'registry', probabilities: { registry: T.RENDER_PICK } } }));
  assert.equal(sure.kind === 'route' && sure.renderMode, 'registry');
});

test('after one answer the policy never asks again: it routes or holds', () => {
  const vague = { specificity: { score: 0.3 }, miss_audience: { noul: 0.95 }, miss_data: { noul: 0.95 }, miss_action: { noul: 0.95 } };
  assert.equal(routeToolbox(base(vague)).kind, 'ask');
  const d = routeToolbox(base(vague), undefined, { answered: true });
  assert.equal(d.kind, 'route');
  // style still a guess after the answer: hold low_confidence, with a reason that says why
  const guess = base({ ...vague, design: { choice: 'unclear', probabilities: { unclear: 0.7, ops_console: T.PICK_AFTER - 0.05 } } });
  const h = routeToolbox(guess, undefined, { answered: true });
  assert.equal(h.kind === 'hold' && h.reason, 'low_confidence');
  assert.match(explain(h)[0], /Asking again would loop/);
  // a middling style after the answer is enough to build
  const mid = base({ specificity: { score: 0.9 }, design: { choice: 'ops_console', probabilities: { ops_console: T.PICK_AFTER, soft_consumer: T.PICK_AFTER - 0.1 } } });
  assert.equal(routeToolbox(mid).kind, 'ask');
  assert.equal(routeToolbox(mid, undefined, { answered: true }).kind, 'route');
  // safety holds still apply after an answer
  const inj = routeToolbox(base({ injection: { noul: 0.9 } }), undefined, { answered: true });
  assert.equal(inj.kind === 'hold' && inj.reason, 'unsafe_or_injection');
});

test('no answers sequence can loop: every answered decision is route or hold', () => {
  for (const spec of [0, 0.5, 1, 1.5, 2]) for (const miss of [0, 0.5, 1]) for (const pick of [0.2, 0.5, 0.9]) {
    const a = base({ specificity: { score: spec }, miss_audience: { noul: miss }, miss_data: { noul: miss }, miss_action: { noul: miss },
      design: { choice: 'ops_console', probabilities: { ops_console: pick, unclear: 1 - pick } } });
    assert.notEqual(routeToolbox(a, undefined, { answered: true }).kind, 'ask');
  }
});

test('approval card joins in the maybe band; other components need COMP_YES', () => {
  const d = routeToolbox(base({ need_approval: { noul: 0.4 }, need_stepper: { noul: 0.59 } }));
  assert.ok(d.kind === 'route');
  if (d.kind !== 'route') return;
  assert.ok(d.components.includes('approval_card'));
  assert.ok(!d.components.includes('stepper'));
  assert.ok(explain(d).some((l) => /maybe band/.test(l)));
});

test('citations in the maybe band add the couldnt-verify check', () => {
  const d = routeToolbox(base({ need_citations: { noul: 0.4 } }));
  assert.ok(d.kind === 'route' && d.checks.includes('couldnt_verify_state'));
  assert.ok(d.kind === 'route' && !d.components.includes('citation_viewer'));
});

test('explain writes one plain line per hold reason', () => {
  const lines = explain({ kind: 'hold', reason: 'jev_error', evidence: {} });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /fail closed/);
});

function sceneAnswers(over: Partial<Record<keyof Answers, unknown>> = {}): Answers {
  return base({
    render: { choice: 'graphics_scene', probabilities: { graphics_scene: 0.82, sandboxed_react: 0.1, registry: 0.08 }, confidence: 0.82 },
    scene_recipe: { choice: 'city_street', probabilities: { city_street: 0.74, landscape: 0.1, none: 0.06, product_hero: 0.04, interior: 0.02, space: 0.02, abstract_shader: 0.02 } },
    specificity: { score: 0.3 },
    miss_audience: { noul: 0.95 },
    design: { choice: 'unclear', probabilities: { unclear: 0.8, ops_console: 0.1, soft_consumer: 0.05, editorial_serif: 0.05 } },
    ...over,
  });
}

test('a scene routes to the graphics lane and does not ask who the screen is for', () => {
  const d = routeToolbox(sceneAnswers());
  assert.equal(d.kind, 'route');
  if (d.kind !== 'route') return;
  assert.equal(d.renderMode, 'graphics_scene');
  if (d.renderMode !== 'graphics_scene') return;
  assert.equal(d.recipe, 'city_street');
  assert.equal('designSystem' in d, false);
  assert.deepEqual(d.checks, ['gfx_frame_critique', 'perf_budget', 'webgl_fallback']);
  const why = explain(d).join(' ');
  assert.match(why, /graphics scene/);
  assert.match(why, /city street/);
  assert.doesNotMatch(why, /Who is this screen for/);
  assert.doesNotMatch(why, /Design system/);
});

test('a scene below SCENE_PICK stays on the old lanes', () => {
  const d = routeToolbox(base({
    render: { choice: 'registry', probabilities: { registry: 0.8, graphics_scene: T.SCENE_PICK - 0.01, sandboxed_react: 0.1 } },
  }));
  assert.equal(d.kind, 'route');
  if (d.kind !== 'route') return;
  assert.equal(d.renderMode, 'registry');
});

test('scene routing still holds for injection and contradiction', () => {
  const injected = routeToolbox(sceneAnswers({ injection: { noul: T.INJECT } }));
  assert.equal(injected.kind === 'hold' && injected.reason, 'unsafe_or_injection');
  const clash = routeToolbox(sceneAnswers({ contradictory: { noul: T.CONTRADICT } }));
  assert.equal(clash.kind === 'hold' && clash.reason, 'contradictory');
});

test('an answered vague scene still routes and does not ask again', () => {
  const d = routeToolbox(sceneAnswers(), undefined, { answered: true });
  assert.equal(d.kind, 'route');
  if (d.kind !== 'route') return;
  assert.equal(d.renderMode, 'graphics_scene');
});

test('a thin recipe falls back to abstract_shader instead of guessing a city', () => {
  const d = routeToolbox(sceneAnswers({
    scene_recipe: { choice: 'none', probabilities: { none: 0.8, city_street: 0.05, landscape: 0.04, product_hero: 0.03, interior: 0.03, space: 0.03, abstract_shader: 0.02 } },
  }));
  assert.equal(d.kind === 'route' && d.renderMode === 'graphics_scene' && d.recipe, 'abstract_shader');
});

test('a specific non-scene UI does not ask who it is for', () => {
  const landing = routeToolbox(base({
    render: { choice: 'sandboxed_react', probabilities: { sandboxed_react: 0.72, registry: 0.18, graphics_scene: 0.1 } },
    specificity: { score: 1.35 },
    miss_audience: { noul: 0.92 },
    design: { choice: 'unclear', probabilities: { unclear: 0.62, soft_consumer: 0.3, ops_console: 0.05, editorial_serif: 0.03 } },
  }));
  assert.equal(landing.kind, 'route');
  if (landing.kind !== 'route') return;
  assert.equal(landing.renderMode, 'sandboxed_react');
  const vague = routeToolbox(base({
    specificity: { score: 0.4 },
    miss_audience: { noul: 0.95 },
    render: { choice: 'sandboxed_react', probabilities: { sandboxed_react: 0.7, registry: 0.2, graphics_scene: 0.1 } },
  }));
  assert.equal(vague.kind === 'ask' && vague.slot, 'audience');
  // Live g11/g12: concrete_ui, specificity under 1.4, high miss_data. Route, do not ask.
  const bakery = routeToolbox(base({
    render: { choice: 'sandboxed_react', probabilities: { sandboxed_react: 0.7, registry: 0.2, graphics_scene: 0.1 } },
    specificity: { score: 1.3 },
    miss_data: { noul: 0.93 },
    miss_audience: { noul: 0.4 },
  }));
  assert.equal(bakery.kind, 'route');
  if (bakery.kind === 'route') assert.equal(bakery.renderMode, 'sandboxed_react');
  const locator = routeToolbox(base({
    render: { choice: 'sandboxed_react', probabilities: { sandboxed_react: 0.74, registry: 0.16, graphics_scene: 0.1 } },
    specificity: { score: 1.38 },
    miss_data: { noul: 0.91 },
  }));
  assert.equal(locator.kind, 'route');
});

test('explain names the real reason for an ask', () => {
  const vague = routeToolbox(base({ specificity: { score: 0.4 }, miss_data: { noul: 0.92 } }));
  assert.match(explain(vague)[1], /Specificity 0\.40/);
  const style = routeToolbox(base({
    specificity: { score: 1.5 },
    render: { choice: 'sandboxed_react', probabilities: { sandboxed_react: 0.3, registry: 0.2, graphics_scene: 0.1 } },
    design: { choice: 'soft_consumer', probabilities: { soft_consumer: 0.5, unclear: 0.1 } },
  }));
  assert.match(explain(style)[1], /visual style is not clear enough: the best design-system pick is 50%/);
});
