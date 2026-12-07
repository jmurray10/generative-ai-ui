/**
 * Turns a scene-model payload into a UISpec and stamps the graphics profile.
 *
 * validateSpec strips profile, gfxOrigin, and recipe, so a model cannot ask for
 * a wider CSP. Only this function puts them back, and only the origin from the
 * server environment — never a value the request body supplied.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { UINode, UISpec } from '../shared/spec.ts';
import { isSceneRecipe, sanitizeGfxOrigin, type SceneRecipe } from '../shared/gfx.ts';
import { validateSpec } from './validate.ts';

export function gfxOriginFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return sanitizeGfxOrigin(env.GFX_ORIGIN);
}

/** Stable non-negative seed from the prompt so two phrasings do not share one street. */
export function promptSeed(prompt: string): number {
  let h = 2166136261;
  for (let i = 0; i < prompt.length; i++) h = Math.imul(h ^ prompt.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function stampGraphicsProfile(spec: UISpec, opts: { recipe: SceneRecipe; gfxOrigin?: string; seed?: number }): UISpec {
  const origin = sanitizeGfxOrigin(opts.gfxOrigin);
  const recipe = isSceneRecipe(opts.recipe) ? opts.recipe : 'abstract_shader';
  const walk = (node: UINode): UINode => {
    const children = node.children?.map(walk);
    if (node.type !== 'ReactArtifact') {
      return children ? { ...node, children } : node;
    }
    const height = typeof node.props?.height === 'number' ? node.props.height : 640;
    return {
      ...node,
      ...(children ? { children } : {}),
      props: {
        ...(node.props ?? {}),
        profile: 'gfx',
        recipe,
        seed: typeof opts.seed === 'number' && Number.isFinite(opts.seed) ? (opts.seed >>> 0) : 1,
        height,
        ...(origin ? { gfxOrigin: origin } : {}),
      },
    };
  };
  return { ...spec, tree: spec.tree.map(walk) };
}

/** True when the client sent back a scene the server had already stamped. */
export function recipeFromRawSpec(raw: unknown): SceneRecipe | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const tree = (raw as { tree?: unknown }).tree;
  if (!Array.isArray(tree)) return undefined;
  const walk = (node: unknown): SceneRecipe | undefined => {
    if (!node || typeof node !== 'object') return undefined;
    const n = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown };
    if (n.type === 'ReactArtifact' && n.props?.profile === 'gfx') {
      return isSceneRecipe(n.props.recipe) ? n.props.recipe : 'abstract_shader';
    }
    if (Array.isArray(n.children)) {
      for (const child of n.children) {
        const found = walk(child);
        if (found) return found;
      }
    }
    return undefined;
  };
  for (const node of tree) {
    const found = walk(node);
    if (found) return found;
  }
  return undefined;
}

export function specFromScenePayload(raw: unknown, recipe: SceneRecipe, gfxOrigin?: string): { spec: UISpec; warnings: string[] } {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const code = typeof obj.code === 'string' ? obj.code : '';
  const { spec, warnings } = validateSpec({
    title: obj.title,
    design: obj.design,
    tree: [{ id: 'scene', type: 'ReactArtifact', props: { code, height: 640 } }],
  });
  if (!code.includes('genui/gfx')) warnings.push('Scene code does not import genui/gfx');
  return { spec: stampGraphicsProfile(spec, { recipe, gfxOrigin }), warnings };
}

let sampleSource: string | undefined;

/** The kit's own sample scene, used when no model is connected and for the headless render. */
export function sampleSceneSource(): string {
  if (sampleSource === undefined) {
    sampleSource = readFileSync(fileURLToPath(new URL('../client/engine/gfx/sample-scene.js', import.meta.url)), 'utf8');
  }
  return sampleSource;
}

export function sampleSceneSpec(recipe: SceneRecipe = 'city_street', gfxOrigin?: string): UISpec {
  const { spec } = specFromScenePayload(
    {
      title: 'City block',
      design: { direction: 'Blue hour, eye-level, short lens', fonts: 'none', palette: ['#1a140f', '#6e3b34', '#9bb4c4'], signature: 'Wet asphalt under a HDRI sky' },
      code: sampleSceneSource(),
    },
    recipe,
    gfxOrigin,
  );
  return spec;
}
