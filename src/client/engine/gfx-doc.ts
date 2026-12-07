/**
 * Scene-profile artifact document. The kit is inlined as a blob module so the
 * opaque iframe never fetches it from the app origin. genui/gfx in the model
 * code is rewritten to that blob URL. The import map is static and only adds
 * three addons and the CC0 asset package on top of the ordinary module lane.
 */
import { artifactCsp } from './artifact-csp.ts';
import { GFX_KIT_SOURCE } from './gfx/kit-source.ts';
import { isSceneRecipe, sanitizeGfxOrigin, type SceneRecipe } from '../../shared/gfx.ts';

const THREE_URL = 'https://esm.sh/three@0.160.0';

export interface GfxDocOptions {
  gfxOrigin?: string;
  recipe?: string;
  seed?: number;
}

const escScript = (code: string): string => JSON.stringify(code).replace(/<\//g, '<\\/');

function moduleImports(): Record<string, string> {
  return {
    react: 'https://esm.sh/react@18.3.1',
    'react-dom': 'https://esm.sh/react-dom@18.3.1',
    'react-dom/client': 'https://esm.sh/react-dom@18.3.1/client',
    'react/jsx-runtime': 'https://esm.sh/react@18.3.1/jsx-runtime',
    'lucide-react': 'https://esm.sh/lucide-react@0.439.0?external=react',
    three: THREE_URL,
    'three/addons/': `${THREE_URL}/examples/jsm/`,
    '@pmndrs/assets/': 'https://esm.sh/@pmndrs/assets@1.7.0/',
    '@react-three/fiber': 'https://esm.sh/@react-three/fiber@8?external=react,react-dom,three',
  };
}

/** Rewrite the model import to the in-iframe blob URL. Both quote styles. */
export function rewriteGfxImport(code: string, blobUrl: string): string {
  const quoted = JSON.stringify(blobUrl);
  return code.split('"genui/gfx"').join(quoted).split("'genui/gfx'").join(quoted);
}

export function buildGfxDoc(code: string, opts: GfxDocOptions = {}, shim = ''): string {
  const origin = sanitizeGfxOrigin(opts.gfxOrigin) ?? '';
  const recipe: SceneRecipe | '' = isSceneRecipe(opts.recipe) ? opts.recipe : '';
  const seed = typeof opts.seed === 'number' && Number.isFinite(opts.seed) ? (opts.seed >>> 0) : 1;
  const policy = artifactCsp(origin || undefined);
  const importMap = JSON.stringify({ imports: moduleImports() });
  const mount = "\n;import { createRoot as __cr } from 'react-dom/client';\n__cr(document.getElementById('root')).render(<App/>);";
  // The blob URL only exists inside the iframe, so the rewrite runs there, before Babel.
  const runner =
    'var _kitUrl=URL.createObjectURL(new Blob([_kit],{type:"text/javascript"}));' +
    'window.__GFX_ORIGIN__=' + JSON.stringify(origin) + ';' +
    'window.__GFX_RECIPE__=' + JSON.stringify(recipe) + ';' +
    'window.__GFX_SEED__=' + JSON.stringify(seed) + ';' +
    'function _swap(s){var q=JSON.stringify(_kitUrl);return String(s).split("\\"genui/gfx\\"").join(q).split("\'genui/gfx\'").join(q);}' +
    'try{var _src=_swap(' + escScript(code) + ');var _full=_src+' + JSON.stringify(mount) + ';' +
    'var _out=Babel.transform(_full,{presets:[["react",{runtime:"automatic"}]],filename:"app.jsx"}).code;' +
    'var _u=URL.createObjectURL(new Blob([_out],{type:"text/javascript"}));import(_u).catch(function(e){window.__err((e&&e.message)||String(e));});}catch(e){window.__err((e&&e.message)||e);}';
  return '<!doctype html><html><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${policy}">` +
    '<script src="https://cdn.tailwindcss.com"></script>' +
    '<script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>' +
    '<script type="importmap">' + importMap + '</script>' +
    '<style>html,body{margin:0;background:#100e0c;height:100%}#root{height:100%;min-height:100%}</style>' +
    '</head><body><div id="root"></div><script>' + shim + '</script><script>var _kit=' + escScript(GFX_KIT_SOURCE) + ';</script><script>' + runner + '</script></body></html>';
}
