import * as THREE from 'three';
import { rng, fbm, noise, track, smooth, mix, clamp, Batch } from './util.js';
import { foliage } from './sky.js';

// Lake outline: land lies left of LEFT and right of RIGHT, for each z (rows sorted by z).
const LEFT = [[-46, 40], [-36, 24], [-27, 12], [-18, 6.5], [-11, 3.6], [-5, 3.3], [-1, 4.5], [2, 3.9], [4.5, 1.6], [7, -1.8], [9.5, -4.6], [13, -7], [20, -8], [27, -4], [32, 5], [37, 18], [43, 60]];
const RIGHT = [[-46, 40], [-36, 26], [-27, 19], [-18, 15.5], [-8, 16.5], [2, 20], [12, 23.5], [22, 24], [30, 22], [37, 18], [43, 8]];
// Stepping stones. The path passes the tree and runs out of sight behind it; to the west it forks, one way along the lake
// and one up through the meadow. Every end lies beyond the first ring of hills, so no view shows it stop.
const PATHS = [
  [[-5.9, 5.6], [-4.6, 5.0], [-3.3, 4.6], [-2.0, 4.0], [-.8, 3.3], [.4, 2.8], [1.4, 2.0], [2.0, .9], [2.0, -.4], [1.6, -1.7], [.8, -3.2], [-.4, -5.2], [-1.1, -7.8], [-.5, -11], [.3, -15], [-.3, -20], [-2.6, -25.5], [-4.2, -33], [-3, -45], [0, -64]],
  [[-5.9, 5.6], [-7.4, 6.2], [-9, 6.6], [-11.5, 7.5], [-14.5, 9.2], [-17.8, 10.6], [-22, 11], [-26.5, 9.4], [-32, 7.6], [-40, 7.5], [-50, 10], [-64, 14]],
  [[-5.9, 5.6], [-7.3, 4.8], [-8.5, 3.6], [-9.3, 2.0], [-10.2, .1], [-11.6, -2.4], [-13.8, -5.2], [-16.6, -8.8], [-20, -11.6], [-24, -12.4], [-29.5, -12.6], [-38, -14.6], [-49, -20], [-60, -27]]];
export const PATH_CURVES = PATHS.map(p => new THREE.CatmullRomCurve3(p.map(([x, z]) => new THREE.Vector3(x, 0, z))));
const cells = new Map(); // path points by 1.2 m square, so a distance check only looks nearby
for (const c of PATH_CURVES) for (const p of c.getSpacedPoints(Math.round(c.getLength() / .3))) { const k = Math.floor(p.x / 1.2) + ',' + Math.floor(p.z / 1.2); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(p); }
export function pathDist(x, z) {
  let m = 1.2; const a = Math.floor(x / 1.2), b = Math.floor(z / 1.2);
  for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) for (const p of cells.get(i + ',' + j) || []) m = Math.min(m, Math.hypot(x - p.x, z - p.z));
  return m;
}

export const banks = z => [track(LEFT, z), track(RIGHT, z)];
export function shoreDist(x, z) { // positive on land
  const w = (fbm(x * .7 + 4, z * .7) - .5) * 1.1;
  return Math.max(track(LEFT, z) - x, x - track(RIGHT, z)) + w;
}
export function height(x, z) {
  const d = shoreDist(x, z);
  if (d < 0) return Math.max(-1.6, d * .75);
  const mound = Math.exp(-(x * x + z * z) / 7) * .32;
  return .5 * (1 - Math.exp(-d * 2.2)) + mound + (fbm(x * .35, z * .35) - .45) * .55 * smooth(.4, 3, d)
    + smooth(6, 26, d) * (1.2 + fbm(x * .09, z * .09) * 3.5);
}

const C = h => new THREE.Color(h);
export function makeGround() {
  const g = new THREE.Group();
  const moss = C('#6d8a35'), dark = C('#3f5a2c'), dirt = C('#7a6245'), mud = C('#3c3a2e'), c = new THREE.Color(), mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  // A fine sheet near the tree, and a coarse one out to the hills that dips under it.
  for (const [size, cells, far] of [[80, 310, false], [230, 120, true]]) {
    const geo = new THREE.PlaneGeometry(size, size, cells, cells).rotateX(-Math.PI / 2).translate(3, 0, -2), p = geo.attributes.position, col = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = height(x, z), n = fbm(x * .8, z * .8);
      p.setY(i, far && Math.max(Math.abs(x - 3), Math.abs(z + 2)) < 37.5 ? y - 1.5 : y);
      c.copy(dark).lerp(moss, smooth(.3, .7, n));
      if (!far) c.lerp(dirt, clamp(smooth(1.1, .3, pathDist(x, z)) * .6 + smooth(1.9, .5, Math.hypot(x, z)) * .5) * mix(.6, 1, n));
      c.lerp(mud, smooth(.2, -.02, y)); col.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.computeVertexNormals();
    // Cut into tiles that share the same points, so what lies behind the viewer is skipped. The lake mirrors a coarser copy (layer 2).
    const T = far ? 4 : 6, idx = geo.index.array, bins = Array.from({ length: T * T }, () => []);
    for (let c = 0; c < cells * cells; c++) { const bin = bins[Math.floor((c / cells | 0) * T / cells) * T + Math.floor(c % cells * T / cells)]; for (let e = 0; e < 6; e++) bin.push(idx[c * 6 + e]); }
    for (const bin of bins) { const t = new THREE.BufferGeometry(); for (const n of ['position', 'normal', 'color']) t.setAttribute(n, geo.attributes[n]); t.setIndex(bin); t.boundingSphere = ball(p, bin); const m = new THREE.Mesh(t, mat); m.receiveShadow = !far; if (!far) m.layers.set(1); g.add(m); }
    if (!far) { const W = cells + 1, q = 5, low = []; for (let j = 0; j < cells; j += q) for (let i = 0; i < cells; i += q) { const a = j * W + i, b = a + q, d = a + q * W, e = d + q; low.push(a, d, b, d, e, b); } const t = new THREE.BufferGeometry(); for (const n of ['position', 'normal', 'color']) t.setAttribute(n, geo.attributes[n]); t.setIndex(low); const m = new THREE.Mesh(t, mat); m.receiveShadow = true; m.layers.set(2); g.add(m); }
  }
  g.add(grass(), litter());
  return g;
}

function ball(p, idx) { const b = new THREE.Box3(), v = new THREE.Vector3(); for (const i of idx) b.expandByPoint(v.fromBufferAttribute(p, i)); return b.getBoundingSphere(new THREE.Sphere()); }

function grass() {
  const R = rng(11), geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, 0, .5, 0, 0, -.36, .5, .1, .36, .5, .1, 0, 1, .38], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(Array(5).fill([0, 1, 0]).flat(), 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute([.42, .46, .42, .42, .46, .42, .8, .82, .74, .8, .82, .74, 1.2, 1.15, .95], 3));
  geo.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const b = new Batch(), o = new THREE.Object3D(), c = new THREE.Color();
  const A = C('#5f8a34'), B = C('#a3b548'), D = C('#3f6f3a');
  for (let i = 0; i < 235000; i++) {
    const near = i < 95000;
    const a = R() * 6.283, far = 9 + 26 * Math.pow(R(), .8), x = near ? mix(-13, 6, R()) : Math.cos(a) * far + 2, z = near ? mix(-7, 11, R()) : Math.sin(a) * far;
    const d = shoreDist(x, z); if (d < .06) continue;
    const pd = pathDist(x, z), n = fbm(x * .6 + 9, z * .6), r = Math.hypot(x, z);
    if (pd < .5 + .22 * noise(x * 2.3, z * 2.3) || r < .75 || (pd < 1 && R() < .6) || (r < 1.7 && R() < .55) || R() > n * 1.7) continue;
    const s = (near ? .115 : .20) * mix(.55, 1.45, R()) * mix(.7, 1.5, n);
    o.position.set(x, height(x, z) - .02, z);
    o.rotation.set((R() - .5) * .5, R() * 6.28, (R() - .5) * .5);
    o.scale.set(near ? .032 : .055, s, s); o.updateMatrix();
    c.copy(D).lerp(A, smooth(.25, .6, n)).lerp(B, smooth(.5, .85, noise(x * 1.7, z * 1.7)) * .75).multiplyScalar(mix(.85, 1.12, R()));
    b.add(o.matrix, c);
  }
  const m = b.buildTiles(geo, foliage({ up: true, vertexColors: true, glow: .35, wrap: .4, wind: 'blade', snow: .92 }), { cast: false });
  m.children.forEach(t => { t.layers.set(1); t.userData.all = t.count; }); m.name = 'grass'; // layer 1 is left out of the reflection
  return m;
}

// Fallen petals and tiny white flowers.
function litter() {
  const R = rng(5), geo = new THREE.CircleGeometry(1, 6).scale(1, .72, 1).rotateX(-Math.PI / 2);
  const b = new Batch(), o = new THREE.Object3D(), c = new THREE.Color();
  for (let i = 0; i < 9000; i++) {
    const a = R() * 6.283, r = Math.pow(R(), .7) * 9, x = Math.cos(a) * r + .6, z = Math.sin(a) * r + .6;
    if (shoreDist(x, z) < .1) continue;
    const s = mix(.022, .042, R());
    o.position.set(x, height(x, z) + mix(.02, .11, R()), z);
    o.rotation.set((R() - .5) * .9, R() * 6.28, (R() - .5) * .9); o.scale.setScalar(s); o.updateMatrix();
    b.add(o.matrix, c.set(R() < .12 ? '#fffaf0' : R() < .5 ? '#f7bccb' : '#fbdbe2'));
  }
  const m = b.build(geo, foliage({ up: true, glow: .2, snow: .8 }), { cast: false });
  m.layers.set(1);
  return m;
}
