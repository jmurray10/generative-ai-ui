/**
 * Graphics-scene lane: closed recipe list, asset-origin check, and the
 * frame-critique thresholds. Code owns every cutoff. A model may only pick
 * from these lists.
 */

export const SCENE_RECIPES = [
  'city_street',
  'landscape',
  'product_hero',
  'interior',
  'space',
  'abstract_shader',
] as const;

export type SceneRecipe = (typeof SCENE_RECIPES)[number];

export const RECIPE_LABEL: Record<SceneRecipe, string> = {
  city_street: 'City street',
  landscape: 'Landscape',
  product_hero: 'Product hero',
  interior: 'Interior',
  space: 'Space',
  abstract_shader: 'Abstract',
};

/** Art direction the scene prompt hands to the model. Not a router input. */
export const RECIPE_BRIEF: Record<SceneRecipe, string> = {
  city_street: 'Eye-level street at golden hour or blue hour. Wet asphalt, brick, glass, concrete. Cinematic grade, fog capped so the street still reads.',
  landscape: 'Terrain, water, or open sky. Rock, grass, water. Clean grade. Watch tiling on large surfaces.',
  product_hero: 'One object on a studio turntable. Metal, glass, or fabric. Soft reflections from a studio environment.',
  interior: 'A room lit from a window or an overcast sky. Wood, plaster, fabric. Ambient occlusion, no light leaks.',
  space: 'No photographic sky. Emissive and metal surfaces, restrained bloom, a star field.',
  abstract_shader: 'A non-representational visual. Keep the fragment cost low. Lite post only.',
};

/** Average of the 0–4 rubric scores required once a vision critique actually returns scores. */
export const GFX_RUBRIC_BAR = 3;

/** Soft cap for a scene build, including one tune pass. Not a hard abort. */
export const GFX_BUILD_CAP_MS = 180_000;

/** Frame time above this asks the kit to drop a quality tier. */
export const GFX_FRAME_BUDGET_MS = 34;

export const FIX_ACTIONS = [
  'set_exposure',
  'set_fog_density',
  'add_ao',
  'raise_bloom_threshold',
  'swap_hdri',
  'swap_material',
  'set_quality',
  'regenerate_section',
] as const;

export type FixAction = (typeof FIX_ACTIONS)[number];

export interface GfxFix {
  action: FixAction;
  arg?: string;
}

/** Rubric the vision call must fill. Code applies GFX_RUBRIC_BAR; the model does not pass itself. */
export const RUBRIC_KEYS = ['lighting', 'materials', 'composition', 'finish', 'aliasing'] as const;
export type RubricKey = (typeof RUBRIC_KEYS)[number];

export interface LumaReport {
  bins: number[];
  mean: number;
  frameMs?: number;
  errors?: string[];
  webgl?: boolean;
  width?: number;
  height?: number;
  degraded?: boolean;
  /** Meshes placed from the CC0 catalog. */
  catalogInstances?: number;
  /** Meshes that are not catalog models and not the ground. */
  primitiveMeshes?: number;
  /** True once a catalog file actually loaded. */
  catalogReady?: boolean;
}

export type CritiqueStatus = 'pass' | 'tune' | 'needs_human' | 'degraded';

export interface CritiqueVerdict {
  status: CritiqueStatus;
  fixes: GfxFix[];
  notes: string[];
  /** Set when a vision model returned scores. Absent when that call did not run. */
  rubricAverage?: number;
  bar: { rubricAverage: number; buildCapMs: number; frameMs: number };
}

const BLOCKED_HOSTS = new Set(['api.x.ai', 'api.typesafe.ai']);

/**
 * A single http(s) origin, or undefined. https anywhere; http only on localhost.
 * Rejects credentials, paths, queries, and characters that could break out of a CSP directive.
 */
export function sanitizeGfxOrigin(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || /[\s;,'"*\\]/.test(trimmed)) return undefined;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return undefined;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol === 'http:') {
    if (!local) return undefined;
  } else if (url.protocol !== 'https:') {
    return undefined;
  }
  if (url.username || url.password || url.search || url.hash) return undefined;
  if (url.pathname !== '/' && url.pathname !== '') return undefined;
  if (!url.hostname || BLOCKED_HOSTS.has(url.hostname)) return undefined;
  return url.origin;
}

export function isSceneRecipe(v: unknown): v is SceneRecipe {
  return typeof v === 'string' && (SCENE_RECIPES as readonly string[]).includes(v);
}

function finite(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
}

/** Bin edge (0–1) where the cumulative histogram crosses `p`. */
function percentile(bins: number[], p: number): number {
  let acc = 0;
  for (let i = 0; i < bins.length; i++) {
    acc += bins[i];
    if (acc >= p) return (i + 0.5) / bins.length;
  }
  return 1;
}

function fix(action: FixAction, arg?: string): GfxFix {
  return arg === undefined ? { action } : { action, arg };
}

/**
 * Deterministic frame check. `pass` is how many tune passes have already run
 * (0 or 1). A second failure is needs_human. Never calls a model.
 */
export function judgeLuma(report: LumaReport, pass: number): CritiqueVerdict {
  const bar = { rubricAverage: GFX_RUBRIC_BAR, buildCapMs: GFX_BUILD_CAP_MS, frameMs: GFX_FRAME_BUDGET_MS };
  const notes: string[] = [];
  if (!report || !Array.isArray(report.bins) || report.bins.length !== 16 || report.bins.some((b) => !Number.isFinite(b) || b < 0)) {
    return { status: 'needs_human', fixes: [], notes: ['Frame report was malformed.'], bar };
  }
  const sum = report.bins.reduce((s, b) => s + b, 0);
  if (sum < 0.9 || sum > 1.1) {
    return { status: 'needs_human', fixes: [], notes: ['Frame histogram was not normalized.'], bar };
  }
  if (report.webgl === false) {
    return { status: 'degraded', fixes: [], notes: ['No WebGL2 context. The scene cannot render.'], bar };
  }
  const mean = finite(report.mean);
  if (Number.isNaN(mean)) return { status: 'needs_human', fixes: [], notes: ['Frame report had no luminance.'], bar };
  const spread = percentile(report.bins, 0.95) - percentile(report.bins, 0.05);
  const hot = report.bins[15] > 0.18;
  const errors = Array.isArray(report.errors) ? report.errors.filter((e) => typeof e === 'string' && e.trim()).slice(0, 8) : [];
  const fixes: GfxFix[] = [];

  // Near-black with no detail: one exposure lift, then a person. A blank clear
  // and an unlit scene look the same in a histogram, so the kit gets one try.
  if (mean < 0.04 && spread < 0.08) {
    notes.push('Frame is nearly black.');
    fixes.push(fix('set_exposure', '1.6'));
  } else if (mean < 0.12) {
    notes.push('Frame is underexposed.');
    fixes.push(fix('set_exposure', '1.35'));
  } else if (mean > 0.82 || hot) {
    notes.push('Highlights are clipped.');
    fixes.push(fix('set_exposure', '0.72'));
    fixes.push(fix('raise_bloom_threshold', '0.92'));
  }
  if (spread < 0.1 && mean >= 0.12 && mean <= 0.82) {
    notes.push('Lighting is flat.');
    fixes.push(fix('add_ao'));
  }
  const frameMs = finite(report.frameMs);
  if (!Number.isNaN(frameMs) && frameMs > GFX_FRAME_BUDGET_MS) {
    notes.push(`Frame time ${frameMs.toFixed(1)} ms is over ${GFX_FRAME_BUDGET_MS} ms.`);
    fixes.push(fix('set_quality', 'low'));
  }
  if (report.degraded) notes.push('Asset origin missed; the kit used the packaged fallback.');
  if (errors.length) notes.push(`Console: ${errors[0]}`);
  const catalogInstances = finite(report.catalogInstances);
  const primitiveMeshes = finite(report.primitiveMeshes);
  const catalogFail = report.catalogReady === true
    && !Number.isNaN(catalogInstances)
    && catalogInstances < 4
    && !Number.isNaN(primitiveMeshes)
    && primitiveMeshes > catalogInstances;
  if (catalogFail) notes.push('Most meshes are primitives. Buildings, vehicles, and people should come from the catalog.');
  if (report.catalogReady === false) notes.push('The catalog origin did not load any models.');

  if (catalogFail) return { status: 'needs_human', fixes: [], notes, bar };

  const imageBad = fixes.some((f) => f.action !== 'set_quality');
  if (pass >= 1 && (imageBad || errors.length)) {
    return { status: 'needs_human', fixes, notes, bar };
  }
  if (pass < 1 && fixes.length && (imageBad || fixes.some((f) => f.action === 'set_quality'))) {
    return { status: 'tune', fixes, notes, bar };
  }
  if (errors.length) return { status: 'needs_human', fixes: [], notes, bar };
  return { status: 'pass', fixes: [], notes, bar };
}

/** Keep only closed-list fixes. Drops regenerate_section so a model cannot loop a rebuild by itself. */
export function sanitizeFixes(raw: unknown, allowRegenerate = false): GfxFix[] {
  if (!Array.isArray(raw)) return [];
  const out: GfxFix[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const action = (item as { action?: unknown }).action;
    if (typeof action !== 'string' || !(FIX_ACTIONS as readonly string[]).includes(action)) continue;
    if (action === 'regenerate_section' && !allowRegenerate) continue;
    const arg = (item as { arg?: unknown }).arg;
    const fixItem: GfxFix = { action: action as FixAction };
    if (typeof arg === 'string' && arg.length > 0 && arg.length <= 80) fixItem.arg = arg;
    out.push(fixItem);
    if (out.length >= 6) break;
  }
  return out;
}

export function rubricAverage(scores: Partial<Record<RubricKey, number>> | null | undefined): number | undefined {
  if (!scores) return undefined;
  const vals = RUBRIC_KEYS.map((k) => scores[k]).filter((n): n is number => typeof n === 'number' && n >= 0 && n <= 4);
  if (vals.length !== RUBRIC_KEYS.length) return undefined;
  return vals.reduce((s, n) => s + n, 0) / vals.length;
}
