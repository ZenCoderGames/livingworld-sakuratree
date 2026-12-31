import * as THREE from 'three';

// Seeded random, so the scene is the same on every load.
export function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
export function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j;
  const u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v);
}
export const fbm = (x, y) => noise(x, y) * .55 + noise(x * 2.1 + 7, y * 2.1) * .3 + noise(x * 4.3, y * 4.3 + 3) * .15;

// Smooth interpolation through [key, value] rows sorted by key.
export function track(rows, k) {
  if (k <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) if (k <= rows[i][0]) {
    const [a, va] = rows[i - 1], [b, vb] = rows[i];
    return mix(va, vb, smooth(a, b, k) * .5 + (k - a) / (b - a) * .5);
  }
  return rows[rows.length - 1][1];
}

export function canvasTexture(size, draw, h = size) {
  const c = document.createElement('canvas');
  c.width = size; c.height = h;
  draw(c.getContext('2d'), size, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Collects instances, then builds one InstancedMesh. n is the shading normal in world space.
export class Batch {
  constructor() { this.m = []; this.c = []; this.n = []; this.r = []; this.root = null; }
  add(matrix, color, n) { this.m.push(...matrix.elements); this.c.push(color.r, color.g, color.b); if (n) this.n.push(n.x, n.y, n.z); if (this.root) this.r.push(...this.root); }
  // Split into tiles, so tiles out of view cost nothing.
  buildTiles(geo, mat, opts, size = 14) { // size 0: one batch for each plant
    const tiles = new Map(), g = new THREE.Group();
    for (let i = 0; i < this.count; i++) {
      const k = !size ? this.r[i * 2] + ',' + this.r[i * 2 + 1] : Math.floor(this.m[i * 16 + 12] / size) + ',' + Math.floor(this.m[i * 16 + 14] / size); let t = tiles.get(k); if (!t) tiles.set(k, t = new Batch());
      for (let j = 0; j < 16; j++) t.m.push(this.m[i * 16 + j]); for (let j = 0; j < 3; j++) { t.c.push(this.c[i * 3 + j]); if (this.n.length) t.n.push(this.n[i * 3 + j]); }
      if (this.r.length) t.r.push(this.r[i * 2], this.r[i * 2 + 1]);
    }
    for (const t of tiles.values()) { const m = t.build(geo, mat, opts); g.add(m); }
    return g;
  }
  get count() { return this.m.length / 16; }
  build(geo, mat, { cast = true, receive = true, cull = true } = {}) {
    geo = geo.clone();
    if (this.n.length) geo.setAttribute('aN', new THREE.InstancedBufferAttribute(new Float32Array(this.n), 3));
    if (this.r.length) geo.setAttribute('aRoot', new THREE.InstancedBufferAttribute(new Float32Array(this.r), 2));
    const mesh = new THREE.InstancedMesh(geo, mat, this.count);
    mesh.instanceMatrix.array.set(this.m);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.c), 3);
    mesh.castShadow = cast; mesh.receiveShadow = receive; mesh.frustumCulled = cull; if (cull) { mesh.computeBoundingSphere(); mesh.boundingSphere.radius += .8; } // room for the wind
    return mesh;
  }
}

// Bake still, untextured meshes that share a material into a few large ones, tile by tile. Same picture, far fewer draw calls.
export function mergeStill(root, size = 24) {
  const lots = new Map(), gone = []; root.updateMatrixWorld(true);
  root.traverse(m => {
    if (!m.isMesh || m.isInstancedMesh || m.children.length || !m.material.userData.merge) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone(); g.deleteAttribute('uv'); g.applyMatrix4(m.matrixWorld);
    const e = m.matrixWorld.elements, n = g.attributes.position.count, at = new Float32Array(n * 2); for (let i = 0; i < n; i++) { at[i * 2] = e[12]; at[i * 2 + 1] = e[14]; } g.setAttribute('aRoot', new THREE.BufferAttribute(at, 2)); // where it stands
    const k = [m.material.uuid, m.castShadow, m.receiveShadow, m.layers.mask, Object.keys(g.attributes).sort(), Math.floor(e[12] / size), Math.floor(e[14] / size)].join();
    if (!lots.has(k)) lots.set(k, { m, gs: [] }); lots.get(k).gs.push(g); gone.push(m);
  });
  for (const m of gone) m.removeFromParent();
  for (const { m, gs } of lots.values()) {
    const geo = new THREE.BufferGeometry();
    for (const name of Object.keys(gs[0].attributes)) { const w = gs[0].attributes[name].itemSize, all = new Float32Array(gs.reduce((a, g) => a + g.attributes[name].count * w, 0)); let o = 0; for (const g of gs) { all.set(g.attributes[name].array, o); o += g.attributes[name].array.length; } geo.setAttribute(name, new THREE.BufferAttribute(all, w)); }
    const one = new THREE.Mesh(geo, m.material); one.castShadow = m.castShadow; one.receiveShadow = m.receiveShadow; one.layers.mask = m.layers.mask; root.add(one);
  }
}

// Leaf cards overlap many layers deep. Drawn nearest first, the graphics card can skip every layer hidden behind another.
// Each frame at most one batch is put in order again, and only once the viewer has moved round it a little.
export class NearFirst {
  constructor(meshes) { this.all = meshes.map(m => { const at = m.instanceMatrix.array, n = m.count, c = new THREE.Vector3(); for (let i = 0; i < n; i++) c.x += at[i * 16 + 12] / n, c.y += at[i * 16 + 13] / n, c.z += at[i * 16 + 14] / n;
    return { m, n, c, seen: null, parts: [m.instanceMatrix, m.instanceColor, m.geometry.attributes.aN, m.geometry.attributes.aRoot].filter(Boolean) }; }); this.i = 0; }
  sort(b, eye) {
    const { n, parts } = b, at = parts[0].array, d = new Float32Array(n); let lo = Infinity, hi = 0;
    for (let i = 0; i < n; i++) { const x = at[i * 16 + 12] - eye.x, y = at[i * 16 + 13] - eye.y, z = at[i * 16 + 14] - eye.z, v = d[i] = Math.sqrt(x * x + y * y + z * z); if (v < lo) lo = v; if (v > hi) hi = v; }
    const B = 256, k = (B - .001) / (hi - lo || 1), start = new Uint32Array(B + 1), to = new Uint32Array(n);
    for (let i = 0; i < n; i++) start[((d[i] - lo) * k | 0) + 1]++; for (let j = 0; j < B; j++) start[j + 1] += start[j]; for (let i = 0; i < n; i++) to[i] = start[(d[i] - lo) * k | 0]++;
    for (const a of parts) { const w = a.itemSize, from = a.array.slice(), A = a.array; for (let i = 0; i < n; i++) { const p = i * w, q = to[i] * w; for (let c = 0; c < w; c++) A[q + c] = from[p + c]; } a.needsUpdate = true; }
    b.seen = (b.seen ?? new THREE.Vector3()).subVectors(eye, b.c).normalize();
  }
  update(eye, all = false) {
    const v = new THREE.Vector3();
    for (let k = 0; k < this.all.length; k++) { const b = this.all[this.i = (this.i + 1) % this.all.length]; if (b.seen && b.seen.dot(v.subVectors(eye, b.c).normalize()) > .985) continue; this.sort(b, eye); if (!all) return; }
  }
}
