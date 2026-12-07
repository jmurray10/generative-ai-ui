/**
 * Download the curated CC0 catalog into assets/gfx/models.
 * Binaries stay out of git. Each zip's license text must say CC0 and its
 * sha256 must match assets/gfx/catalog.json before any file is copied.
 *
 *   node scripts/gfx-fetch.mjs
 *
 * Kenney's download links are signed and short-lived. This script asks for a
 * fresh link. It does not hotlink the files at runtime.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(join(root, 'assets/gfx/catalog.json'), 'utf8'));
const cache = join(root, 'assets/gfx/cache');
const outRoot = join(root, 'assets/gfx');
mkdirSync(cache, { recursive: true });
mkdirSync(join(outRoot, 'licenses'), { recursive: true });

const UA = 'Mozilla/5.0 (compatible; genui-playground/0.1; +https://github.com/jmurray10/generative-ai-ui)';

async function signedZip(kenneyPath) {
  const id = Buffer.from(kenneyPath, 'utf8').toString('hex');
  const res = await fetch(`https://kenney.nl/download-link/${id}`, {
    headers: {
      'User-Agent': UA,
      Accept: 'application/json',
      Referer: `https://kenney.nl/${kenneyPath}`,
      Origin: 'https://kenney.nl',
    },
  });
  if (!res.ok) throw new Error(`Kenney link ${kenneyPath} HTTP ${res.status}`);
  const body = await res.json();
  if (!body.url || typeof body.url !== 'string') throw new Error(`Kenney link ${kenneyPath} had no url`);
  const file = await fetch(body.url, { headers: { 'User-Agent': UA, Referer: 'https://kenney.nl/' } });
  if (!file.ok) throw new Error(`Kenney zip ${kenneyPath} HTTP ${file.status}`);
  return Buffer.from(await file.arrayBuffer());
}

function unzipEntry(zipPath, entry) {
  return execFileSync('unzip', ['-p', zipPath, entry], { maxBuffer: 32 * 1024 * 1024 });
}

for (const pack of catalog.packs) {
  process.stdout.write(`fetch ${pack.id}...\n`);
  const buf = await signedZip(pack.kenney);
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== pack.sha256) throw new Error(`${pack.id} sha256 ${sha} != ${pack.sha256}`);
  const dir = mkdtempSync(join(tmpdir(), 'gfx-zip-'));
  const zipPath = join(dir, 'pack.zip');
  writeFileSync(zipPath, buf);
  try {
    const license = unzipEntry(zipPath, 'License.txt').toString('utf8');
    if (!/Creative Commons Zero, CC0/i.test(license)) throw new Error(`${pack.id} license text is not CC0`);
    writeFileSync(join(outRoot, 'licenses', `${pack.id}.txt`), license);
    writeFileSync(join(cache, `${pack.id}.zip`), buf);
    const copiedTex = new Set();
    for (const asset of catalog.assets.filter((a) => a.pack === pack.id)) {
      const bytes = unzipEntry(zipPath, asset.zipPath);
      const dest = join(outRoot, asset.file);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, bytes);
      if (asset.textureFrom && !copiedTex.has(asset.textureTo)) {
        const tex = unzipEntry(zipPath, asset.textureFrom);
        const texDest = join(outRoot, asset.textureTo);
        mkdirSync(dirname(texDest), { recursive: true });
        writeFileSync(texDest, tex);
        copiedTex.add(asset.textureTo);
      }
      process.stdout.write(`  ${asset.id} ${bytes.length} bytes\n`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`catalog ready under ${join(outRoot, 'models')}`);
