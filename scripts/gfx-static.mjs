/**
 * Static asset origin for the graphics lane. CORS * because the artifact iframe
 * is an opaque origin. Serves only assets/gfx. No binaries are committed;
 * put CC0 files here yourself (see assets/gfx/MANIFEST.json and NOTICE).
 *
 *   node scripts/gfx-static.mjs
 *   GFX_ORIGIN=http://127.0.0.1:8091
 *
 * Do not point GFX_ORIGIN at the playground's API origin.
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'gfx');
const port = Number(process.env.GFX_PORT || 8091);
const types = { '.hdr': 'image/vnd.radiance', '.exr': 'image/x-exr', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.json': 'application/json', '.txt': 'text/plain' };

createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const file = resolve(root, '.' + decodeURIComponent(url.pathname));
  const base = resolve(root);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  const inside = file === base || file.startsWith(base + sep);
  if (!inside || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  const ext = file.slice(file.lastIndexOf('.'));
  res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
}).listen(port, '127.0.0.1', () => {
  console.log(`gfx origin http://127.0.0.1:${port} serving ${root}`);
});
