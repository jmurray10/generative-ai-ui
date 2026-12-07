/**
 * Content-Security-Policy for sandboxed artifacts.
 *
 * The default string is the historical artifact policy: five script hosts, no
 * asset CDN. A graphics scene may add exactly one sanitized origin, and only
 * to img-src and connect-src. script-src stays put so the kit cannot be swapped
 * for a script hosted on the asset origin.
 */

const SCRIPT = "script-src 'unsafe-inline' 'unsafe-eval' blob: https://unpkg.com https://cdn.tailwindcss.com https://esm.sh";
const STYLE = "style-src 'unsafe-inline' https://cdn.tailwindcss.com https://fonts.googleapis.com";
const FONT = 'font-src data: https://cdn.tailwindcss.com https://esm.sh https://fonts.gstatic.com';
const IMG = 'img-src data: blob: https://unpkg.com https://cdn.tailwindcss.com https://esm.sh';
const CONNECT = 'connect-src https://unpkg.com https://cdn.tailwindcss.com https://esm.sh https://api.open-meteo.com https://api.coingecko.com https://api.github.com';

export function artifactCsp(gfxOrigin?: string): string {
  const img = gfxOrigin ? `${IMG} ${gfxOrigin}` : IMG;
  const connect = gfxOrigin ? `${CONNECT} ${gfxOrigin}` : CONNECT;
  return [
    "default-src 'none'",
    SCRIPT,
    STYLE,
    img,
    FONT,
    connect,
    'worker-src blob:',
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
}

/** Plain artifacts. Graphics scenes add pointer lock; that does not widen the network. */
export function artifactFramePolicy(profile?: string): { sandbox: string; allow: string } {
  if (profile === 'gfx') {
    return { sandbox: 'allow-scripts allow-pointer-lock', allow: 'autoplay; encrypted-media; pointer-lock' };
  }
  return { sandbox: 'allow-scripts', allow: 'autoplay; encrypted-media' };
}
