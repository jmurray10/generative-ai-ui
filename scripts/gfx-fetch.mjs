/**
 * Download the photoreal CC0 catalog into assets/gfx.
 * Binaries stay out of git. Poly Haven files are 1k glTF; each glTF md5 is
 * pinned and every included file is checked against the md5 in that response.
 * ambientCG packs are 1K JPG zips; the zip sha256 is pinned, then Color,
 * NormalGL, and Roughness are copied out.
 *
 *   node scripts/gfx-fetch.mjs
 *
 * Poly Haven's API asks for a unique User-Agent. The assets themselves are CC0.
 * This script does not hotlink them at runtime.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(join(root, 'assets/gfx/catalog.json'), 'utf8'));
const outRoot = join(root, 'assets/gfx');
const UA = 'genui-playground/0.1 (catalog; https://github.com/jmurray10/generative-ai-ui)';

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
  return res.json();
}

async function getBuf(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function md5(buf) {
  return createHash('md5').update(buf).digest('hex');
}

async function fetchModel(asset) {
  const files = await getJson(`https://api.polyhaven.com/files/${asset.polyhaven}`);
  const gltf = files.gltf?.['1k']?.gltf;
  if (!gltf?.url || !gltf.md5) throw new Error(`${asset.id} has no 1k gltf`);
  if (gltf.md5 !== asset.gltfMd5) throw new Error(`${asset.id} gltf md5 ${gltf.md5} != ${asset.gltfMd5}`);
  const dir = join(outRoot, dirname(asset.file));
  mkdirSync(dir, { recursive: true });
  const gltfBytes = await getBuf(gltf.url);
  if (md5(gltfBytes) !== gltf.md5) throw new Error(`${asset.id} gltf bytes do not match md5`);
  writeFileSync(join(outRoot, asset.file), gltfBytes);
  const include = gltf.include || {};
  for (const [rel, file] of Object.entries(include)) {
    if (!file.url || !file.md5) throw new Error(`${asset.id} include ${rel} has no md5`);
    const bytes = await getBuf(file.url);
    if (md5(bytes) !== file.md5) throw new Error(`${asset.id} include ${rel} md5 mismatch`);
    const dest = join(dir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
  process.stdout.write(`  ${asset.id} gltf + ${Object.keys(include).length} files\n`);
}

function unzipEntry(zipPath, entry) {
  return execFileSync('unzip', ['-p', zipPath, entry], { maxBuffer: 32 * 1024 * 1024 });
}

function unzipList(zipPath) {
  return execFileSync('unzip', ['-Z1', zipPath], { maxBuffer: 4 * 1024 * 1024 }).toString('utf8').split('\n').filter(Boolean);
}

async function fetchMaterial(asset) {
  const url = `https://ambientCG.com/get?file=${asset.ambientcg}_1K-JPG.zip`;
  const buf = await getBuf(url);
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== asset.sha256) throw new Error(`${asset.id} zip sha256 ${sha} != ${asset.sha256}`);
  if (buf.slice(0, 2).toString() !== 'PK') throw new Error(`${asset.id} is not a zip`);
  const tmp = mkdtempSync(join(tmpdir(), 'gfx-acg-'));
  const zipPath = join(tmp, 'pack.zip');
  writeFileSync(zipPath, buf);
  try {
    const names = unzipList(zipPath);
    const want = [
      ['diff.jpg', '_Color.jpg'],
      ['normal.jpg', '_NormalGL.jpg'],
      ['rough.jpg', '_Roughness.jpg'],
    ];
    const dir = join(outRoot, 'materials', asset.id);
    mkdirSync(dir, { recursive: true });
    for (const [outName, suffix] of want) {
      const entry = names.find((n) => n.endsWith(suffix));
      if (!entry) throw new Error(`${asset.id} zip has no ${suffix}`);
      writeFileSync(join(dir, outName), unzipEntry(zipPath, entry));
    }
    process.stdout.write(`  ${asset.id} 1k maps\n`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

mkdirSync(outRoot, { recursive: true });
for (const asset of catalog.assets) {
  process.stdout.write(`fetch ${asset.id}...\n`);
  if (asset.kind === 'model') await fetchModel(asset);
  else if (asset.kind === 'material') await fetchMaterial(asset);
  else throw new Error(`unknown kind ${asset.kind}`);
}
console.log('catalog ready');
