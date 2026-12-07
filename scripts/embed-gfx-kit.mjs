/**
 * Refresh src/client/engine/gfx/kit-source.ts from kit.js.
 * The browser cannot read kit.js off disk, and the artifact iframe cannot
 * fetch it from the app origin. The string is what the iframe imports.
 *
 *   node scripts/embed-gfx-kit.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src/client/engine/gfx/kit.js'), 'utf8');
const out = '/* Generated from kit.js by scripts/embed-gfx-kit.mjs. Do not edit. */\n'
  + 'export const GFX_KIT_SOURCE = ' + JSON.stringify(src) + ';\n';
writeFileSync(join(root, 'src/client/engine/gfx/kit-source.ts'), out);
console.log(`embedded ${src.length} bytes of kit.js`);
