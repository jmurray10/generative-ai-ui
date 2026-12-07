/**
 * genui/gfx — preloaded graphics toolkit for the graphics_scene lane.
 *
 * Interim assets: @pmndrs/assets 1.7.0 (CC0-1.0; HDRIs are Poly Haven, resized).
 * They are imported as JS modules and decoded with EXRLoader.parse. The load
 * method is avoided: fetch of a data URL is blocked by the artifact CSP.
 *
 * Target assets: when window.__GFX_ORIGIN__ is a server-stamped origin, HDR, PBR
 * maps, and glTF are fetched from there first. Any failure falls back to the
 * packaged CC0 set or to procedural materials.
 *
 * Asset modules are imported at runtime, not at the top of this file. A static
 * import would download every HDRI into every scene. The catalog below is closed.
 */
import * as THREE from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export const KIT_VERSION = 1;
export { THREE };

/** pmndrs file stem for each public HDRI name. Poly Haven, CC0, via @pmndrs/assets. */
const HDRI = {
  venice_sunset: 'venice',
  city: 'city',
  sunset: 'sunset',
  dawn: 'dawn',
  sunrise: 'sunrise',
  night: 'night',
  sky: 'sky',
  forest: 'forest',
  park: 'park',
  studio: 'studio',
  warehouse: 'warehouse',
  lobby: 'lobby',
  apartment: 'apartment',
  workshop: 'workshop',
  hall: 'hall',
  lab: 'lab',
  esplanade: 'esplanade',
  bridge: 'bridge',
};

/** CC0 glTF packaged as JS modules. Not Khronos sample models. */
const MODELS = { suzi: 'suzi', bunny: 'bunny' };

/**
 * Curated catalog. Ids match assets/gfx/catalog.json. Files are served from
 * GFX_ORIGIN (scripts/gfx-fetch.mjs). Clones share one template's geometry.
 * A hard cap keeps a street from turning into an unbounded draw list.
 */
const CATALOG = {
  street_lamp: { file: 'models/street_lamp/model.gltf', role: 'prop' },
  barrel: { file: 'models/barrel/model.gltf', role: 'prop' },
  wine_barrel: { file: 'models/wine_barrel/model.gltf', role: 'prop' },
  crate: { file: 'models/crate/model.gltf', role: 'prop' },
  utility_box: { file: 'models/utility_box/model.gltf', role: 'prop' },
  bench: { file: 'models/bench/model.gltf', role: 'prop' },
  barrier: { file: 'models/barrier/model.gltf', role: 'prop' },
  covered_car: { file: 'models/covered_car/model.gltf', role: 'vehicle' },
  hydrant: { file: 'models/hydrant/model.gltf', role: 'prop' },
  shutter: { file: 'models/shutter/model.gltf', role: 'prop' },
};
const ROLE_HEIGHT = { building: 0, vehicle: 0, prop: 0, person: 0 };
const PBR = ['asphalt', 'brick', 'concrete', 'metal', 'facade'];
const CATALOG_BUDGET = 48;
const catalogTemplates = new Map();

function gfxOrigin() {
  const raw = typeof window.__GFX_ORIGIN__ === 'string' ? window.__GFX_ORIGIN__ : '';
  return raw.replace(/\/$/, '');
}

function loadGltf(url) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(url, resolve, undefined, reject);
  });
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pbrCache = new Map();

function loadTexture(url, colorSpace) {
  return new Promise((resolve, reject) => {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(url, (tex) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = colorSpace;
      resolve(tex);
    }, undefined, reject);
  });
}

async function pbrMaterial(name, repeat) {
  const key = name + ':' + (repeat ? repeat.join('x') : '1');
  if (pbrCache.has(key)) return pbrCache.get(key);
  const base = gfxOrigin() + '/materials/' + name + '/';
  const map = await loadTexture(base + 'diff.jpg', THREE.SRGBColorSpace);
  const normal = await loadTexture(base + 'normal.jpg', THREE.LinearSRGBColorSpace);
  const rough = await loadTexture(base + 'rough.jpg', THREE.LinearSRGBColorSpace);
  const rep = repeat || [1, 1];
  map.repeat.set(rep[0], rep[1]);
  normal.repeat.set(rep[0], rep[1]);
  rough.repeat.set(rep[0], rep[1]);
  const aniso = current && current.renderer ? current.renderer.capabilities.getMaxAnisotropy() : 4;
  map.anisotropy = aniso;
  normal.anisotropy = aniso;
  rough.anisotropy = aniso;
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap: normal,
    roughnessMap: rough,
    roughness: 1,
    metalness: name === 'metal' ? 0.9 : 0.02,
  });
  pbrCache.set(key, mat);
  return mat;
}

function facadeBlock(shell, glass, w, d, h, floors) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), shell);
  body.position.y = h / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  body.userData.gfxCatalog = 'facade';
  group.add(body);
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.28, d + 0.35), shell);
  cornice.position.y = h - 0.08;
  cornice.castShadow = true;
  cornice.userData.gfxCatalog = 'facade';
  group.add(cornice);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.15, 0.18, d + 0.2), shell);
  sill.position.y = 0.15;
  sill.userData.gfxCatalog = 'facade';
  group.add(sill);
  const cols = Math.max(2, Math.round(w / 1.6));
  const rows = Math.max(2, floors);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 1.35), glass);
      const x = -w / 2 + ((col + 0.5) * w) / cols;
      const y = 1.35 + row * ((h - 2.2) / rows);
      win.position.set(x, y, d / 2 + 0.08);
      win.userData.gfxCatalog = 'facade';
      group.add(win);
      const reveal = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.28, 0.08), shell);
      reveal.position.set(x, y, d / 2 + 0.01);
      reveal.userData.gfxCatalog = 'facade';
      group.add(reveal);
    }
  }
  return group;
}

const RECIPE = {
  city_street: { hdri: 'venice_sunset', post: 'cinematic', fog: 0, fogColor: '#c9d3dc', eye: [0, 1.7, 8], look: [0, 3.2, -28] },
  landscape: { hdri: 'sunset', post: 'clean', fog: 0.008, fogColor: '#c4b19a', eye: [0, 8, 18], look: [0, 2, 0] },
  product_hero: { hdri: 'studio', post: 'clean', fog: 0, fogColor: '#111111', eye: [1.6, 1.1, 2.4], look: [0, 0.6, 0] },
  interior: { hdri: 'apartment', post: 'cinematic', fog: 0.02, fogColor: '#161410', eye: [0, 1.6, 4], look: [0, 1.4, -1] },
  space: { hdri: null, post: 'lite', fog: 0, fogColor: '#000000', eye: [0, 2, 8], look: [0, 0, 0] },
  abstract_shader: { hdri: null, post: 'lite', fog: 0, fogColor: '#0c0c10', eye: [0, 1.2, 4], look: [0, 0.4, 0] },
};

const hdriCache = new Map();
const modelCache = new Map();
let current = null;
const errors = [];

window.addEventListener('error', (event) => {
  errors.push(String((event && event.message) || event).slice(0, 200));
  if (errors.length > 8) errors.shift();
});

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function reducedMotion() {
  try {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) {
    return false;
  }
}

function decodeDataUrl(dataUrl) {
  const comma = String(dataUrl).indexOf(',');
  const b64 = comma >= 0 ? String(dataUrl).slice(comma + 1) : String(dataUrl);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function textureFromParsed(parsed, flipY) {
  const tex = new THREE.DataTexture(parsed.data, parsed.width, parsed.height, parsed.format, parsed.type);
  tex.colorSpace = parsed.colorSpace || THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = flipY === true;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

function canvasTexture(draw, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  draw(g, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function noise(g, size, paint) {
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const n = Math.random();
      const c = paint(n, x, y);
      img.data[i] = c[0];
      img.data[i + 1] = c[1];
      img.data[i + 2] = c[2];
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

function albedo(kind) {
  if (kind === 'brick_wall') {
    return canvasTexture((g, size) => {
      g.fillStyle = '#6e3b34';
      g.fillRect(0, 0, size, size);
      const cols = 6;
      const rows = 12;
      const mw = size / cols;
      const mh = size / rows;
      for (let row = 0; row < rows; row++) {
        const shift = row % 2 ? mw / 2 : 0;
        for (let col = -1; col <= cols; col++) {
          const shade = 90 + ((row * 3 + col * 5) % 40);
          g.fillStyle = 'rgb(' + (shade + 40) + ',' + Math.floor(shade * 0.45) + ',' + Math.floor(shade * 0.38) + ')';
          g.fillRect(col * mw + shift + 2, row * mh + 2, mw - 4, mh - 4);
        }
      }
    }, 256);
  }
  if (kind === 'wood') {
    return canvasTexture((g, size) => {
      g.fillStyle = '#6b4a2e';
      g.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y++) {
        const band = 80 + Math.floor(18 * Math.sin(y / 3) + 10 * Math.sin(y / 11));
        g.strokeStyle = 'rgba(' + (band + 30) + ',' + Math.floor(band * 0.62) + ',' + Math.floor(band * 0.35) + ',0.45)';
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(size, y + Math.sin(y / 7) * 2);
        g.stroke();
      }
    }, 256);
  }
  if (kind === 'asphalt_wet') {
    return canvasTexture((g, size) => {
      noise(g, size, (n) => {
        const v = 28 + Math.floor(n * 22);
        return [v, v, v + 2];
      });
    }, 256);
  }
  if (kind === 'grass') {
    return canvasTexture((g, size) => {
      noise(g, size, (n) => [40 + n * 30, 90 + n * 50, 36]);
    }, 128);
  }
  if (kind === 'rock') {
    return canvasTexture((g, size) => {
      noise(g, size, (n) => {
        const v = 70 + n * 50;
        return [v, v * 0.92, v * 0.82];
      });
    }, 128);
  }
  if (kind === 'concrete' || kind === 'plaster') {
    return canvasTexture((g, size) => {
      const base = kind === 'plaster' ? 210 : 150;
      noise(g, size, (n) => {
        const v = base + (n - 0.5) * 24;
        return [v, v, v - 2];
      });
    }, 128);
  }
  return null;
}

function makeMaterial(name, opts) {
  const repeat = opts && opts.repeat ? opts.repeat : [1, 1];
  const map = albedo(name);
  if (map) map.repeat.set(repeat[0], repeat[1]);
  if (name === 'glass') {
    return new THREE.MeshStandardMaterial({
      color: '#9bb4c4',
      metalness: 0.92,
      roughness: 0.06,
      envMapIntensity: 1.2,
    });
  }
  if (name === 'metal') {
    return new THREE.MeshStandardMaterial({
      color: (opts && opts.color) || '#b9bdc4',
      metalness: 1,
      roughness: 0.28,
      envMapIntensity: 1,
    });
  }
  if (name === 'water') {
    return new THREE.MeshStandardMaterial({
      color: '#1c4c62',
      metalness: 0.2,
      roughness: 0.12,
      envMapIntensity: 1.3,
    });
  }
  if (name === 'asphalt_wet') {
    const mat = new THREE.MeshPhysicalMaterial({
      color: '#2a2c30',
      map,
      metalness: 0.12,
      roughness: 0.32,
      clearcoat: 0.45,
      clearcoatRoughness: 0.35,
      envMapIntensity: 0.9,
    });
    return mat;
  }
  const rough = name === 'brick_wall' || name === 'concrete' || name === 'rock' || name === 'plaster' ? 0.86 : 0.7;
  return new THREE.MeshStandardMaterial({
    color: (opts && opts.color) || '#ffffff',
    map,
    roughness: rough,
    metalness: 0.02,
    envMapIntensity: 0.6,
  });
}

async function loadPackagedExr(stem) {
  // Runtime asset module. See the file header.
  const mod = await import('@pmndrs/assets/hdri/' + stem + '.exr.js');
  const parsed = new EXRLoader().parse(decodeDataUrl(mod.default).buffer);
  return textureFromParsed(parsed, false);
}

async function loadHdri(name) {
  const key = HDRI[name] ? name : 'venice_sunset';
  if (hdriCache.has(key)) return hdriCache.get(key);
  const origin = typeof window.__GFX_ORIGIN__ === 'string' ? window.__GFX_ORIGIN__ : '';
  const stem = HDRI[key];
  let tex = null;
  let degraded = false;
  if (origin) {
    try {
      const res = await fetch(origin + '/hdri/' + stem + '.hdr');
      if (!res.ok) throw new Error(String(res.status));
      const parsed = new RGBELoader().parse(await res.arrayBuffer());
      tex = textureFromParsed(parsed, true);
    } catch (e) {
      tex = null;
    }
  }
  if (!tex) {
    try { tex = await loadPackagedExr(stem); }
    catch (e) { degraded = true; }
  }
  const record = { tex, degraded };
  hdriCache.set(key, record);
  return record;
}

function applyEnv(stage, record, opts) {
  const tex = record.tex;
  const pmrem = new THREE.PMREMGenerator(stage.renderer);
  const envMap = pmrem.fromEquirectangular(tex).texture;
  pmrem.dispose();
  stage.scene.environment = envMap;
  if (!opts || opts.background !== false) stage.scene.background = tex;
  stage.degraded = stage.degraded || record.degraded;
  if (stage.envMap && stage.envMap !== envMap) stage.envMap.dispose();
  stage.envMap = envMap;
}

function parseGltf(buffer) {
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(buffer, '', (gltf) => resolve(gltf.scene), reject);
  });
}

async function loadModel(name) {
  const key = MODELS[name];
  if (!key) throw new Error('unknown model ' + name);
  if (modelCache.has(key)) return modelCache.get(key).clone(true);
  const origin = typeof window.__GFX_ORIGIN__ === 'string' ? window.__GFX_ORIGIN__ : '';
  let scene = null;
  if (origin) {
    try {
      const res = await fetch(origin + '/models/' + key + '.glb');
      if (!res.ok) throw new Error(String(res.status));
      scene = await parseGltf(await res.arrayBuffer());
    } catch (e) {
      scene = null;
    }
  }
  if (!scene) {
    // Runtime asset module. See the file header.
    const mod = await import('@pmndrs/assets/models/' + key + '.glb.js');
    scene = await parseGltf(decodeDataUrl(mod.default).buffer);
  }
  modelCache.set(key, scene);
  return scene.clone(true);
}

function histogram(renderer) {
  const w = 64;
  const h = 36;
  const copy = document.createElement('canvas');
  copy.width = w;
  copy.height = h;
  const g = copy.getContext('2d', { willReadFrequently: true });
  g.drawImage(renderer.domElement, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h).data;
  const bins = new Array(16).fill(0);
  let sum = 0;
  const n = w * h;
  for (let i = 0; i < data.length; i += 4) {
    const y = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    sum += y;
    bins[Math.min(15, Math.floor(y * 16))]++;
  }
  for (let i = 0; i < 16; i++) bins[i] = n ? bins[i] / n : 0;
  return { bins, mean: n ? sum / n : 0, width: renderer.domElement.width, height: renderer.domElement.height };
}

function median(xs) {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function mountHud(stage) {
  if (document.getElementById('gfx-controls')) return;
  const bar = document.createElement('div');
  bar.id = 'gfx-controls';
  bar.style.cssText = 'position:absolute;left:12px;top:12px;z-index:2;display:flex;gap:12px;padding:8px 10px;background:rgba(12,10,8,0.72);color:#f4efe6;font:12px/1.2 ui-sans-serif,system-ui,sans-serif;border-radius:8px';
  function slider(label, min, max, step, value, onInput) {
    const wrap = document.createElement('label');
    wrap.style.cssText = 'display:flex;align-items:center;gap:6px';
    wrap.appendChild(document.createTextNode(label));
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => onInput(Number(input.value)));
    wrap.appendChild(input);
    return wrap;
  }
  bar.appendChild(slider('Time of day', 0, 24, 0.1, 18, (v) => stage.setTime(v)));
  bar.appendChild(slider('Haze', 0, 1, 0.01, 0.2, (v) => stage.setHaze(v)));
  (document.body || document.documentElement).appendChild(bar);
  stage.setTime(18);
  stage.setHaze(0.2);
}

export async function createStage(canvas, options) {
  if (!canvas) throw new Error('createStage needs a canvas');
  const opts = options || {};
  const recipeName = RECIPE[opts.recipe] ? opts.recipe : (RECIPE[window.__GFX_RECIPE__] ? window.__GFX_RECIPE__ : 'abstract_shader');
  const recipe = RECIPE[recipeName];
  // The renderer creates the context so preserveDrawingBuffer is actually set.
  // A context created earlier would ignore that flag and toDataURL/drawImage would read black.
  canvas.style.visibility = 'hidden';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
  if (!renderer.capabilities.isWebGL2) {
    const err = new Error('WebGL2 is not available');
    err.webgl = false;
    throw err;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = opts.tone === 'aces' ? THREE.ACESFilmicToneMapping : THREE.AgXToneMapping;
  renderer.toneMappingExposure = num(opts.exposure, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(recipe.fogColor);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  camera.position.set(recipe.eye[0], recipe.eye[1], recipe.eye[2]);
  camera.lookAt(recipe.look[0], recipe.look[1], recipe.look[2]);
  const sun = new THREE.DirectionalLight('#ffe0c0', 2.4);
  sun.position.set(18, 22, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 60;
  sun.shadow.camera.left = -20;
  sun.shadow.camera.right = 20;
  sun.shadow.camera.top = 20;
  sun.shadow.camera.bottom = -20;
  scene.add(sun);
  scene.add(new THREE.HemisphereLight('#d5e4f2', '#3a2a22', 0.35));
  if (recipe.fog > 0) scene.fog = new THREE.FogExp2(recipe.fogColor, recipe.fog);
  if (recipeName === 'space') {
    const positions = new Float32Array(600 * 3);
    for (let i = 0; i < positions.length; i++) positions[i] = (Math.random() - 0.5) * 80;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: '#f4f1e6', size: 0.06 })));
  }

  const stage = {
    recipe: recipeName,
    scene,
    camera,
    renderer,
    sun,
    envMap: null,
    degraded: false,
    catalogReady: false,
    catalogCount: 0,
    motion: !reducedMotion(),
    composer: null,
    bloom: null,
    frameTimes: [],
    onFrames: [],
    raf: 0,
    running: false,
    pixelCap: 1.5,
    quality: 'high',
  };

  function resize() {
    const parent = canvas.parentElement;
    const w = canvas.clientWidth || (parent && parent.clientWidth) || 1280;
    const h = canvas.clientHeight || (parent && parent.clientHeight) || 720;
    const pr = Math.min(window.devicePixelRatio || 1, stage.pixelCap);
    renderer.setPixelRatio(pr);
    renderer.setSize(Math.max(2, w), Math.max(2, h), false);
    camera.aspect = Math.max(2, w) / Math.max(2, h);
    camera.updateProjectionMatrix();
    if (stage.composer) stage.composer.setSize(Math.max(2, w), Math.max(2, h));
  }

  function renderFrame() {
    if (stage.composer) stage.composer.render();
    else renderer.render(scene, camera);
  }

  function loop(now) {
    stage.raf = requestAnimationFrame(loop);
    const t0 = performance.now();
    const dt = Math.min(0.05, stage.last ? (now - stage.last) / 1000 : 0.016);
    stage.last = now;
    if (stage.motion) {
      const base = recipe.eye;
      camera.position.x = base[0] + Math.sin(now / 4000) * 0.35;
      camera.position.z = base[2] + Math.sin(now / 7000) * 0.6;
      camera.lookAt(recipe.look[0], recipe.look[1], recipe.look[2]);
    }
    for (let i = 0; i < stage.onFrames.length; i++) stage.onFrames[i](dt);
    renderFrame();
    stage.frameTimes.push(performance.now() - t0);
    if (stage.frameTimes.length > 60) stage.frameTimes.shift();
    if (!stage.readyPosted && stage.presented) {
      stage.readyPosted = true;
      try { parent.postMessage({ __gfxReady: true }, '*'); } catch (e) { /* not in an iframe */ }
    }
  }

  async function rebuildPost(preset) {
    resize();
    const size = renderer.getSize(new THREE.Vector2());
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    if (preset === 'cinematic' && stage.quality === 'high') {
      try {
        const gtao = new GTAOPass(scene, camera, size.x, size.y);
        gtao.output = GTAOPass.OUTPUT.Default;
        composer.addPass(gtao);
      } catch (e) {
        console.error('GTAO unavailable', e && e.message);
      }
    }
    if (preset !== 'none' && stage.quality !== 'low') {
      const bloom = new UnrealBloomPass(size, preset === 'lite' ? 0.15 : 0.28, 0.4, 0.85);
      composer.addPass(bloom);
      stage.bloom = bloom;
    } else {
      stage.bloom = null;
    }
    if (stage.quality !== 'low') {
      try { composer.addPass(new SMAAPass(size.x, size.y)); } catch (e) { console.error('SMAA unavailable', e && e.message); }
    }
    composer.addPass(new OutputPass());
    stage.composer = composer;
    stage.postPreset = preset;
  }

  stage.resize = resize;
  stage.env = async (name, envOpts) => {
    const record = await loadHdri(name || recipe.hdri || 'venice_sunset');
    applyEnv(stage, record, envOpts);
    return stage;
  };
  stage.mat = async (name, matOpts) => makeMaterial(name || 'concrete', matOpts || {});
  stage.model = async (name) => loadModel(name);
  stage.post = async (preset) => {
    const name = preset === 'cinematic' || preset === 'clean' || preset === 'lite' || preset === 'none' ? preset : 'lite';
    try {
      await rebuildPost(name);
    } catch (e) {
      console.error('post failed', e && e.message);
    }
    return stage;
  };
  stage.onFrame = (fn) => { if (typeof fn === 'function') stage.onFrames.push(fn); return stage; };
  stage.tune = (fixes) => {
    const list = Array.isArray(fixes) ? fixes : [];
    for (let i = 0; i < list.length; i++) {
      const f = list[i] || {};
      if (f.action === 'set_exposure') renderer.toneMappingExposure = clamp(num(f.arg, 1), 0.45, 1.25);
      else if (f.action === 'set_fog_density') {
        const v = clamp(num(f.arg, 0.01), 0, 0.08);
        const far = stage.streetFar || 64;
        const end = Math.max(28, far * (1 - Math.min(0.65, v * 8)));
        scene.fog = new THREE.Fog('#c9d3dc', Math.max(12, end * 0.45), end + 8);
      }
      else if (f.action === 'add_ao') {
        stage.quality = 'high';
        stage.postPreset = 'cinematic';
      }
      else if (f.action === 'raise_bloom_threshold' && stage.bloom) stage.bloom.threshold = clamp(num(f.arg, stage.bloom.threshold + 0.08), 0.5, 1);
      else if (f.action === 'swap_hdri') stage.env(String(f.arg || 'studio'), { background: true });
      else if (f.action === 'swap_material') {
        const parts = String(f.arg || '').split('>');
        if (parts.length === 2 && parts[0] && parts[1]) {
          const next = makeMaterial(parts[1], {});
          scene.traverse((obj) => {
            if (obj.isMesh && obj.userData && obj.userData.gfxMat === parts[0]) obj.material = next;
          });
        }
      } else if (f.action === 'set_quality') {
        stage.quality = f.arg === 'high' || f.arg === 'mid' ? f.arg : 'low';
        stage.pixelCap = stage.quality === 'high' ? 1.5 : 1;
        if (stage.quality === 'low') renderer.shadowMap.enabled = false;
      }
    }
    if (stage.postPreset) stage.post(stage.postPreset);
    return stage;
  };
  stage.capture = () => {
    let report;
    try {
      renderFrame();
      report = histogram(renderer);
    } catch (e) {
      report = { bins: new Array(16).fill(0), mean: 0, width: 0, height: 0 };
      report.bins[0] = 1;
      errors.push('capture failed: ' + ((e && e.message) || e));
    }
    report.frameMs = median(stage.frameTimes);
    report.errors = errors.slice();
    report.webgl = true;
    report.degraded = stage.degraded === true;
    let catalogInstances = 0;
    let primitiveMeshes = 0;
    scene.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.userData && obj.userData.gfxCatalog) catalogInstances += 1;
      else if (obj.userData && obj.userData.gfxGround) return;
      else primitiveMeshes += 1;
    });
    report.catalogInstances = catalogInstances;
    report.primitiveMeshes = primitiveMeshes;
    report.catalogReady = stage.catalogReady === true;
    try {
      const shot = document.createElement('canvas');
      const src = renderer.domElement;
      const scale = Math.min(1, 480 / Math.max(1, src.width));
      shot.width = Math.max(2, Math.round(src.width * scale));
      shot.height = Math.max(2, Math.round(src.height * scale));
      shot.getContext('2d').drawImage(src, 0, 0, shot.width, shot.height);
      const jpeg = shot.toDataURL('image/jpeg', 0.6).split(',')[1];
      if (jpeg && jpeg.length <= 400000) report.jpeg = jpeg;
    } catch (e) { /* a tainted canvas still has a histogram */ }
    try { parent.postMessage({ __gfxReport: report }, '*'); } catch (e) { /* parent may be absent */ }
    return report;
  };
  stage.expose = () => {
    const genui = window.genui;
    if (genui && typeof genui.expose === 'function') {
      genui.expose({
        pauseCamera: { description: 'Stop the automatic camera move', run: () => { stage.motion = false; return 'paused'; } },
        resumeCamera: { description: 'Resume the automatic camera move', run: () => { stage.motion = !reducedMotion(); return 'moving'; } },
        setExposure: {
          description: 'Set the scene exposure',
          params: { value: 'number' },
          run: (args) => { stage.tune([{ action: 'set_exposure', arg: String(args && args.value) }]); return 'exposure ' + renderer.toneMappingExposure; },
        },
        setTimeOfDay: {
          description: 'Set the time of day, 0 to 24',
          params: { hours: 'number' },
          run: (args) => { stage.setTime(args && args.hours); return 'time ' + args.hours; },
        },
        setHaze: {
          description: 'Set fog density from 0 (clear) to 1 (thick)',
          params: { amount: 'number' },
          run: (args) => { stage.setHaze(args && args.amount); return 'haze ' + args.amount; },
        },
      });
    }
    window.genui = window.genui || {};
    window.genui.capture = () => stage.capture();
    return stage;
  };
  async function templateFor(id) {
    if (catalogTemplates.has(id)) return catalogTemplates.get(id);
    const spec = CATALOG[id];
    if (!spec) throw new Error('unknown catalog asset ' + id);
    const base = gfxOrigin();
    if (!base) throw new Error('GFX_ORIGIN is not set');
    const gltf = await loadGltf(base + '/' + spec.file);
    catalogTemplates.set(id, gltf.scene);
    stage.catalogReady = true;
    return gltf.scene;
  }

  function fitHeight(root, height) {
    root.scale.set(1, 1, 1);
    root.position.set(0, 0, 0);
    root.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(root);
    let h = box.max.y - box.min.y;
    if (height > 0) {
      root.scale.multiplyScalar(height / Math.max(0.001, h));
    } else if (h > 12 || (h > 0 && h < 0.2)) {
      const target = h > 12 ? 6 : 0.8;
      root.scale.multiplyScalar(target / Math.max(0.001, h));
    }
    if (root.scale.x !== 1) {
      root.updateMatrixWorld(true);
      box = new THREE.Box3().setFromObject(root);
    }
    const fitted = box;
    root.position.x -= (fitted.min.x + fitted.max.x) / 2;
    root.position.z -= (fitted.min.z + fitted.max.z) / 2;
    root.position.y -= fitted.min.y;
  }

  stage.asset = async (id, opts) => {
    if (stage.catalogCount >= CATALOG_BUDGET) throw new Error('catalog budget of ' + CATALOG_BUDGET + ' reached');
    const spec = CATALOG[id];
    const src = await templateFor(id);
    const clone = src.clone(true);
    if (!spec) throw new Error('unknown catalog asset ' + id);
    const height = opts && opts.height ? opts.height : 0;
    fitHeight(clone, height);
    const wrap = new THREE.Group();
    wrap.add(clone);
    const at = (opts && opts.at) || [0, 0, 0];
    wrap.position.set(at[0], at[1] || 0, at[2] || 0);
    if (opts && opts.yaw) wrap.rotation.y = opts.yaw;
    wrap.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.userData.gfxCatalog = id;
      obj.castShadow = true;
      obj.receiveShadow = true;
    });
    stage.scene.add(wrap);
    stage.catalogCount += 1;
    return wrap;
  };

  /** Place the same catalog model at several points. Clones share the template geometry. */
  stage.repeat = async (id, placements) => {
    const list = Array.isArray(placements) ? placements : [];
    const out = [];
    for (let i = 0; i < list.length; i++) out.push(await stage.asset(id, list[i]));
    return out;
  };

  stage.street = async (opts) => {
    const seed = (opts && opts.seed != null ? Number(opts.seed) : Number(window.__GFX_SEED__)) >>> 0;
    const rnd = mulberry32(seed || 1);
    const length = 48 + rnd() * 70;
    const roadW = 7 + rnd() * 2.5;
    const walk = 2.6 + rnd() * 1.2;
    const gap = 1.2 + rnd() * 3.5;
    const asphalt = await pbrMaterial('asphalt', [Math.ceil(length / 4), 3]);
    const concrete = await pbrMaterial('concrete', [8, 2]);
    const brick = await pbrMaterial('brick', [5, 7]);
    const facade = await pbrMaterial('facade', [3, 4]);
    const glass = new THREE.MeshPhysicalMaterial({
      color: '#1c2830',
      metalness: 0.72,
      roughness: 0.16,
      envMapIntensity: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    concrete.color.set('#6a7178');
    asphalt.color.set('#8e9498');
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(roadW + walk * 2 + 28, length + 24), asphalt);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, -length / 2 + 4);
    ground.receiveShadow = true;
    ground.userData.gfxGround = true;
    stage.scene.add(ground);
    for (const side of [-1, 1]) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(walk, 0.12, length), concrete);
      slab.position.set(side * (roadW / 2 + walk / 2), 0.06, -length / 2 + 4);
      slab.receiveShadow = true;
      slab.userData.gfxGround = true;
      stage.scene.add(slab);
    }
    const shells = [brick, facade, concrete];
    for (const side of [-1, 1]) {
      let z = -6 - rnd() * 4;
      while (z > -length) {
        const floors = 2 + Math.floor(rnd() * (3 + Math.min(6, (-z / length) * 8)));
        const h = 4.2 + floors * 3.1;
        const w = 7 + rnd() * 7;
        const d = 8 + rnd() * 5;
        const shell = shells[Math.floor(rnd() * shells.length)];
        const block = facadeBlock(shell, glass, w, d, h, floors);
        block.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        block.position.set(side * (roadW / 2 + walk + d / 2 + 0.4), 0, z - w / 2);
        stage.scene.add(block);
        if (rnd() > 0.72 && stage.catalogCount < 36) {
          await stage.asset('shutter', { at: [side * (roadW / 2 + walk + 0.15), 1.4, z - 1], yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
        }
        z -= w + gap;
      }
    }
    const lamps = Math.min(6, Math.max(3, Math.floor(length / 16)));
    for (let i = 0; i < lamps; i++) {
      const z = -8 - (i / lamps) * (length - 12);
      const side = i % 2 === 0 ? -1 : 1;
      await stage.asset('street_lamp', { at: [side * (roadW / 2 + 0.6), 0, z], yaw: side > 0 ? Math.PI : 0 });
    }
    const props = ['hydrant', 'barrel', 'crate', 'bench', 'utility_box', 'wine_barrel', 'barrier'];
    const propCount = 4 + Math.floor(rnd() * 3);
    for (let i = 0; i < propCount; i++) {
      const id = props[Math.floor(rnd() * props.length)];
      const side = rnd() > 0.5 ? 1 : -1;
      const z = -5 - rnd() * (length - 10);
      await stage.asset(id, { at: [side * (roadW / 2 + walk * 0.45), 0, z], yaw: rnd() * Math.PI * 2 });
    }
    await stage.asset('covered_car', { at: [-(roadW / 2 - 1.4), 0, -10 - rnd() * 8], yaw: rnd() > 0.5 ? 0.05 : Math.PI });
    if (rnd() > 0.35) {
      await stage.asset('covered_car', { at: [roadW / 2 - 1.4, 0, -22 - rnd() * 14], yaw: Math.PI + 0.04 });
    }
    for (const side of [-1, 1]) {
      let z = -18 - rnd() * 8;
      let placed = 0;
      while (z > -length && placed < 4) {
        const h = 16 + rnd() * 22;
        const w = 9 + rnd() * 8;
        const d = 9 + rnd() * 5;
        const shell = shells[Math.floor(rnd() * shells.length)];
        const block = facadeBlock(shell, glass, w, d, h, Math.min(7, Math.round(h / 4)));
        block.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        block.position.set(side * (roadW / 2 + walk + 14 + rnd() * 6), 0, z);
        stage.scene.add(block);
        z -= w + 6 + rnd() * 8;
        placed += 1;
      }
    }
    const capMat = shells[Math.floor(rnd() * shells.length)];
    for (let i = -1; i <= 1; i++) {
      const h = 9 + rnd() * 8;
      const block = facadeBlock(capMat, glass, 12, 8, h, Math.min(5, Math.round(h / 3.4)));
      block.position.set(i * 11, 0, -length - 2);
      stage.scene.add(block);
    }
    renderer.setClearColor('#c5ced6', 1);
    stage.streetFar = length;
    scene.fog = new THREE.Fog('#c5ced6', length * 0.72, length * 1.55);
    scene.backgroundIntensity = 0.8;
    scene.environmentIntensity = 0.55;
    if (stage.bloom) {
      stage.bloom.threshold = 0.96;
      stage.bloom.strength = 0.12;
    }
    stage.setTime(9 + rnd() * 7);
    const timeInput = document.querySelector('#gfx-controls input[aria-label="Time of day"]');
    if (timeInput) timeInput.value = String(Math.round(stage._hours * 10) / 10);
    stage.present();
    return stage;
  };

  stage.setTime = (hours) => {
    const t = ((Number(hours) % 24) + 24) % 24;
    stage._hours = t;
    const ang = ((t - 6) / 12) * Math.PI;
    const elev = Math.sin(ang);
    sun.position.set(Math.cos(ang) * 22, Math.max(2, elev * 24), 10);
    sun.color.set(t < 9 || t > 16 ? '#ffc59a' : '#fff6ea');
    sun.intensity = elev > 0.25 ? 1.35 : 0.45;
    renderer.toneMappingExposure = elev > 0.25 ? 0.74 : 0.62;
    return stage;
  };

  stage.setHaze = (amount) => {
    const v = clamp(Number(amount), 0, 1);
    const far = stage.streetFar || 64;
    const end = Math.max(32, far * (1 - v * 0.4));
    scene.fog = new THREE.Fog('#c9d3dc', Math.max(14, end * 0.42), end + 10);
    return stage;
  };

  stage.present = () => {
    if (stage.presented) return stage;
    stage.presented = true;
    canvas.style.visibility = 'visible';
    return stage;
  };

  stage.start = () => {
    if (stage.running) return stage;
    stage.running = true;
    resize();
    stage.raf = requestAnimationFrame(loop);
    return stage;
  };
  stage.dispose = () => {
    stage.running = false;
    cancelAnimationFrame(stage.raf);
    if (stage.composer) stage.composer.dispose();
    renderer.dispose();
  };

  canvas.addEventListener('pointerdown', (ev) => {
    stage.drag = { x: ev.clientX, y: ev.clientY, ox: camera.position.x, oz: camera.position.z };
    stage.motion = false;
  });
  window.addEventListener('pointermove', (ev) => {
    if (!stage.drag) return;
    camera.position.x = stage.drag.ox + (ev.clientX - stage.drag.x) * 0.01;
    camera.position.z = stage.drag.oz + (ev.clientY - stage.drag.y) * 0.01;
  });
  window.addEventListener('pointerup', () => { stage.drag = null; });
  if (recipeName === 'city_street' || recipeName === 'interior') {
    canvas.addEventListener('click', () => {
      if (canvas.requestPointerLock) canvas.requestPointerLock();
    });
  }
  window.addEventListener('message', (ev) => {
    if (ev.source !== window.parent || !ev.data) return;
    if (ev.data.__gfxCall === 'capture') stage.capture();
    else if (ev.data.__gfxCall === 'tune') stage.tune(ev.data.fixes);
  });

  resize();
  if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(canvas.parentElement || canvas);
  if (recipe.hdri) {
    try { await stage.env(recipe.hdri, { background: true, intensity: 1 }); }
    catch (e) { console.error('env failed', e && e.message); }
  }
  const wanted = opts.quality === 'low' || opts.quality === 'mid' || opts.quality === 'high' ? opts.quality : 'high';
  stage.quality = wanted;
  stage.pixelCap = wanted === 'high' ? 1.5 : 1;
  await stage.post(recipe.post);
  // quality:auto measures ~30 frames and drops a tier. The first frames use the
  // recipe preset so a still capture is not stuck on the fallback.
  if (!opts.quality || opts.quality === 'auto') {
    let seen = 0;
    const acc = [];
    stage.onFrame(() => {
      seen += 1;
      if (stage.frameTimes.length) acc.push(stage.frameTimes[stage.frameTimes.length - 1]);
      if (seen === 30) {
        const avg = acc.reduce((s, n) => s + n, 0) / (acc.length || 1);
        if (avg > 28) stage.tune([{ action: 'set_quality', arg: 'low' }]);
        else if (avg > 18) stage.tune([{ action: 'set_quality', arg: 'mid' }]);
      }
    });
  }
  stage.start();
  stage.expose();
  mountHud(stage);
  current = stage;
  window.__gfxStage = stage;
  // A city stays hidden until street() has placed the models, so the first
  // frame the host captures is not an empty road. Other recipes show immediately.
  if (recipeName === 'city_street') setTimeout(() => stage.present(), 15000);
  else stage.present();
  return stage;
}

export async function mat(name, opts) {
  if (!current) throw new Error('createStage first');
  return current.mat(name, opts);
}

export async function model(name) {
  if (!current) throw new Error('createStage first');
  return current.model(name);
}
