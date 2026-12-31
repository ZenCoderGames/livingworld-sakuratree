import * as THREE from 'three';
import { rng, mix, smooth, fbm, noise, clamp, canvasTexture, Batch, mergeStill } from './util.js';
import { foliage, SUN } from './sky.js';
import { TIME, EYE, CLEARING, DISSOLVE, SOLID } from './wind.js';
import { SKY } from './daylight.js';
import { height, shoreDist, pathDist, PATH_CURVES } from './ground.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), C = h => new THREE.Color(h);

// Lumpy stone. Moss is painted on faces that look up.
function stone(seed, sx, sy, sz, mossy, base = '#8d8681', detail = 6) {
  const geo = new THREE.IcosahedronGeometry(1, detail), p = geo.attributes.position, v = V(0, 0, 0), col = [], c = C('#fff');
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise(v.x * 1.5 + seed, v.y * 1.5 + v.z * 1.7 + seed), m = fbm(v.x * 4 + seed, v.z * 4 + v.y * 5);
    // Slice the ball with a few planes so the stone gets chiselled faces.
    let k = 1; const d = v.clone();
    for (let j = 0; j < 9; j++) { const a = j * 2.4 + seed, u = 1 - (j + .5) / 4.5, s = Math.sqrt(1 - u * u), q = d.x * Math.cos(a) * s + d.y * u + d.z * Math.sin(a) * s; if (q > .1) k = Math.min(k, (.66 + .16 * noise(j * 3.1, seed)) / q); }
    v.multiplyScalar(k * (.92 + n * .28 + m * .16));
    v.y = Math.sign(v.y) * Math.pow(Math.abs(v.y), .8);
    p.setXYZ(i, v.x * sx, v.y * sy, v.z * sz);
  }
  geo.computeVertexNormals();
  // Blend normals of coincident points for a smooth surface.
  const map = new Map(), N = geo.attributes.normal, key = i => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
  for (let i = 0; i < p.count; i++) { const k = key(i), a = map.get(k) || V(0, 0, 0); a.add(v.fromBufferAttribute(N, i)); map.set(k, a); }
  const g1 = C(base), g2 = C(base).multiplyScalar(.62), m1 = C('#7f9c37'), m2 = C('#56752e');
  for (let i = 0; i < p.count; i++) {
    const n = map.get(key(i)); const l = v.copy(n).normalize(); N.setXYZ(i, l.x, l.y, l.z);
    const f = fbm(p.getX(i) * 3 + seed, p.getZ(i) * 3 + p.getY(i) * 4);
    c.copy(g2).lerp(g1, smooth(.25, .7, f)).lerp(f > .5 ? m1 : m2, mossy * smooth(.15, .7, l.y + (f - .5) * 1.3));
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}
const stoneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .92 });
function put(g, geo, x, y, z, ry = 0) { const m = new THREE.Mesh(geo, stoneMat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; g.add(m); return m; }

function rocks(g) {
  const R = rng(31);
  [[-2.9, 2.6, .85, .55, .65], [-4.3, 1.6, .5, .4, .45], [2.9, -1.6, .55, .4, .5], [3.6, 1.9, .75, .42, .55], [-6.4, 3.2, .9, .6, .7], [-3.2, -3, .8, .5, .6], [4.6, -.5, .55, .3, .45]]
    .forEach(([x, z, a, b, c], i) => put(g, stone(i * 3.7 + 2, a, b, c, .95), x, height(x, z) + b * .18, z, i));
  // Rocks along the waterline.
  for (let z = 11, i = 0; z > -9; z -= mix(.45, 1.0, R()), i++) {
    let x = -12; while (shoreDist(x, z) > .02 && x < 12) x += .06;
    if (R() < .22) continue;
    const s = mix(.24, .58, R() * R());
    put(g, stone(i * 1.9 + 40, s * mix(1, 1.5, R()), s * .7, s, .9), x - .04, .06 + s * .1, z, R() * 6);
  }
  // More along the far banks.
  for (let i = 0, k = 0; i < 6000 && k < 46; i++) {
    const a = R() * 6.283, r = mix(10, 38, R()), x = 6 + Math.cos(a) * r, z = 2 + Math.sin(a) * r; if (Math.abs(shoreDist(x, z)) > .1 || (x < 6 && z > -9 && z < 11)) continue;
    const s = mix(.35, 1.0, R() * R()); put(g, stone(k * 2.7 + 200, s * mix(1, 1.6, R()), s * .7, s, .9), x, .04 + s * .1, z, R() * 6); k++;
  }
  // Stepping stones: eight shapes, turned and scaled, tilted to lie on the slope.
  const kinds = Array.from({ length: 8 }, () => new Batch()), o = new THREE.Object3D(), up = V(0, 1, 0), nrm = V(0, 0, 0), spin = new THREE.Quaternion(), c = C('#fff'), laid = [];
  for (const curve of PATH_CURVES) {
    const n = Math.round(curve.getLength() / .86);
    for (let i = 0; i <= n; i++) {
      const q = curve.getPointAt(i / n), x = q.x + (R() - .5) * .18, z = q.z + (R() - .5) * .18, y = height(x, z), e = .3, s = mix(.85, 1.15, R());
      if (laid.some(([a, b]) => Math.hypot(a - x, b - z) < .62)) continue; laid.push([x, z]);
      nrm.set(height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e)).normalize();
      o.position.set(x, y + .045, z); o.quaternion.setFromUnitVectors(up, nrm).multiply(spin.setFromAxisAngle(up, R() * 6.283)); o.scale.set(s, 1, s * mix(.9, 1.1, R())); o.updateMatrix();
      kinds[R() * 8 | 0].add(o.matrix, c.setScalar(mix(.9, 1.06, R())));
    }
  }
  kinds.forEach((b, i) => { const t = b.buildTiles(stone(i * 2.3 + 90, .48, .075, .37, .18, '#b9aca4', 3), stoneMat, { cast: false }, 40); t.children.forEach(m => m.layers.set(1)); g.add(t); }); // too flat to be seen in the lake
}

function lantern(g) {
  const L = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color: '#97908a', roughness: .95, flatShading: true }); mat.userData.merge = true;
  const moss = new THREE.MeshStandardMaterial({ color: '#7d8a5a', roughness: 1, flatShading: true }); moss.userData.merge = true;
  const add = (geo, y, m = mat) => { const k = new THREE.Mesh(geo, m); k.position.y = y; k.castShadow = k.receiveShadow = true; L.add(k); return k; };
  const cyl = (a, b, h, s = 6) => new THREE.CylinderGeometry(a, b, h, s);
  add(cyl(.34, .42, .16), .08, moss); add(cyl(.25, .33, .1), .21);
  add(cyl(.125, .16, .72, 14), .62); add(cyl(.17, .17, .06, 14), .64);
  add(cyl(.36, .2, .14), 1.05); add(cyl(.38, .38, .07), 1.155);
  add(cyl(.2, .2, .04), 1.21); add(cyl(.24, .22, .04), 1.545);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3, p = add(new THREE.BoxGeometry(.07, .32, .07), 1.375);
    p.position.x = Math.sin(a) * .205; p.position.z = Math.cos(a) * .205; p.rotation.y = a;
  }
  const flame = add(new THREE.SphereGeometry(.1, 12, 10), 1.37, new THREE.MeshBasicMaterial()); flame.castShadow = false;
  // At night the lantern lights the bank, and a second warm lamp lights the crown from below.
  const lamp = new THREE.PointLight('#ffbf85', 0, 9, 1.6); lamp.position.y = 1.5; L.add(lamp);
  const up = new THREE.PointLight('#ffd2a6', 0, 18, 1); up.position.set(1.2, 1.1, 7.6); g.add(up);
  g.userData.light = n => { flame.material.color.setRGB(2.2 + n * 2.4, 1.35 + n * 1.2, .62 + n * .4); lamp.intensity = n * 5.5; up.intensity = n * 5; };
  // Six-sided roof with upturned corners.
  const pts = [], idx = [], rings = [[.07, .34], [.17, .24], [.30, .13], [.43, .06], [.5, .045], [.48, -.02], [.2, -.03]];
  rings.forEach(([r, y], k) => { for (let j = 0; j < 24; j++) {
    const a = j / 24 * Math.PI * 2, s = (a % (Math.PI / 3)) - Math.PI / 6, hex = Math.cos(Math.PI / 6) / Math.cos(s), corner = Math.pow(Math.abs(s) / (Math.PI / 6), 3);
    pts.push(Math.sin(a) * r * hex * 1.12, y + corner * .1 * smooth(.2, .5, r), Math.cos(a) * r * hex * 1.12);
    if (k < rings.length - 1) { const A = k * 24 + j, B = k * 24 + (j + 1) % 24; idx.push(A, A + 24, B, B, A + 24, B + 24); }
  } });
  let roof = new THREE.BufferGeometry(); roof.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); roof.setIndex(idx); roof.computeVertexNormals();
  add(roof, 1.59, moss);
  add(cyl(.1, .07, .05, 12), 1.95); add(new THREE.SphereGeometry(.085, 14, 10).scale(1, 1.25, 1), 2.05);
  L.position.set(3.05, height(3.05, .75) - .03, .75); L.rotation.y = .3; g.add(L);
}

function leafTexture(hue, long) {
  return canvasTexture(256, (g, S) => {
    const R = rng(4);
    for (let i = 0; i < 46; i++) {
      const a = i * 2.4, d = Math.sqrt((46 - i) / 46) * S * .37, l = long ? 30 : 24;
      g.save(); g.translate(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d); g.rotate(R() * 6.28);
      g.fillStyle = `hsl(${hue + R() * 14} 38% ${mix(62, 92, i / 46)}%)`;
      g.beginPath(); g.moveTo(0, -l); g.quadraticCurveTo(l * .55, 0, 0, l); g.quadraticCurveTo(-l * .55, 0, 0, -l); g.fill(); g.restore();
    }
  });
}

// A clump of cards shaded like one soft volume.
function puff(b, R, x, y, z, rx, ry, rz, count, size, dark, light) {
  const n = V(0, 0, 0), o = new THREE.Object3D(), c = C('#fff'), out = V(0, 0, 0);
  for (let i = 0; i < count; i++) {
    n.set(R() - .5, R() - .5, R() - .5).normalize();
    const d = mix(.62, 1, Math.sqrt(R())) * (.82 + .3 * noise(n.x * 3 + x, n.y * 3 + n.z * 2 + z));
    o.position.set(x + n.x * rx * d, y + n.y * ry * d, z + n.z * rz * d);
    o.rotation.set(R() * 6.28, R() * 6.28, R() * 6.28); o.scale.setScalar(size * mix(.7, 1.3, R())); o.updateMatrix();
    out.set(n.x / rx, n.y / ry, n.z / rz).normalize();
    const lit = clamp(.45 + .35 * out.y + .3 * out.dot(SUN) + (R() - .5) * .3);
    b.add(o.matrix, c.copy(dark).lerp(light, lit), out);
  }
}

// Background trees: [x, z, height, spread, kind] (0 cherry, 1 willow, 2 conifer)
const TREES = [[-9, -9, 5.4, 3.0, 0], [-15, -14, 7, 4, 0], [-3.5, -15, 5.2, 3, 0], [-20, -5, 7, 4, 0], [2.6, -19, 5, 2.8, 0], [18.5, -11, 5.2, 3.4, 0], [22, -5, 6.2, 3.8, 0], [19, -21, 5.6, 3.6, 0], [28, -15, 7.5, 4.4, 0], [8.5, -31, 6, 3.6, 0], [26, -31, 7, 4, 0],
    [15.8, -30, 8, 3.4, 1], [-8, -24, 9, 3.6, 2], [0, -30, 10, 3.6, 2], [24, -24, 10, 3.2, 2], [31, -26, 11, 3.6, 2], [-16, -27, 11, 4, 2], [35, -9, 10, 4, 2], [-26, -17, 10, 4.5, 2], [20, -38, 11, 3.8, 2], [10, -43, 10, 4, 2],
    // The rest of the circle: west meadow, south bank, east bank.
    [-24, 5, 6.5, 3.8, 0], [-20, 16, 6, 3.6, 0], [-14, 25, 7, 4, 0], [-1, 40, 6.5, 3.8, 0], [18, 43, 7, 4, 0], [31, 23, 6.5, 3.8, 0], [28, 9, 6, 3.6, 0], [35, 0, 7, 4, 0], [-30, 22, 7.5, 4.2, 0], [30, 37, 7, 4, 0], [8, 47, 7.5, 4.2, 0],
    [-8, 31, 7, 3.2, 1], [27, 32, 8, 3.4, 1], [26, 16, 7, 3, 1],
    [-31, 13, 9.5, 4, 2], [-25, 28, 10, 4, 2], [-8, 44, 11, 4, 2], [13, 52, 11, 4, 2], [24, 49, 10, 4, 2], [38, 15, 10, 4, 2], [40, 29, 11, 4, 2], [-36, 1, 11, 4.2, 2], [-34, -9, 9.5, 4, 2], [-18, 37, 10.5, 4, 2], [43, 5, 11, 4, 2]];
const tuft = (x, z, h, s, i) => { const a = i * 2.4, d = Math.sqrt(i / 9) * s * .8; return V(x + Math.cos(a) * d, height(x, z) + h * mix(.95, .5, i / 9) + (noise(x + i * 7.3, z) - .5) * 1.1, z + Math.sin(a) * d); };
// Places for birds to stand on the background trees. home is the tree's outline, which birds in flight go round.
export function treeSpots() {
  const out = [];
  for (const [x, z, h, s, k] of TREES) {
    const y = height(x, z), home = { c: V(x, y + h * (k === 1 ? .55 : .72), z), r: V(s * (k ? 1 : 1.2), h * .42, s * (k ? 1 : 1.2)), root: [x, z] };
    if (k === 0) for (let i = 0; i < 6; i++) { const p = tuft(x, z, h, s, i); p.y += s * .3 * .96 + .06; out.push({ p, home }); }
    else out.push({ p: V(x, y + h * (k === 1 ? 1.03 : 1.09) + .05, z), home });
  }
  return out;
}

function shrubs(g, blossomTex) {
  const R = rng(77), leaves = new Batch(), pinkB = new Batch(), wood = new THREE.MeshLambertMaterial({ color: '#5a4038', alphaToCoverage: true });
  wood.onBeforeCompile = m => {
    m.uniforms.uEye = EYE; m.uniforms.uVeil = SOLID.uVeil;
    m.vertexShader = m.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uEye; attribute vec2 aRoot; varying float vOpen;' + CLEARING).replace('#include <begin_vertex>', '#include <begin_vertex>\nvOpen = clearing(aRoot);');
    m.fragmentShader = m.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vOpen;' + SOLID.glsl).replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n' + DISSOLVE);
  };
  wood.customProgramCacheKey = () => 'trunk'; wood.userData.merge = true;
  const card = new THREE.PlaneGeometry(1, 1), G1 = C('#2f4f2a'), G2 = C('#9dbb4e');
  [[-5.2, -1.2, 1.15, .85], [-7.2, .6, 1.3, .95], [-8.6, -2.4, 1.6, 1.2], [-3.6, -4.6, 1.1, .8], [1.1, -5.2, .9, .65], [2.6, -6.4, 1.2, .85], [-11.9, 3.3, 1.5, 1.1]]
    .forEach(([x, z, r, h]) => (leaves.root = [x, z]) && puff(leaves, R, x, height(x, z) + h * .5, z, r, h, r, 620 * r | 0, .3, G1, G2));
  const D1 = C('#e39ab5'), D2 = C('#ffe6ea'), W1 = C('#6f8f45'), W2 = C('#cfdc83'), P1 = C('#2c4b3c'), P2 = C('#6d8f63');
  for (const [x, z, h, s, k] of TREES) {
    const y = height(x, z); leaves.root = pinkB.root = [x, z];
    const m = new THREE.Mesh(new THREE.CylinderGeometry(.09 * s * .5, .1 * s, h * .75, 7).translate(0, h * .375, 0), wood); m.position.set(x, y - .1, z); m.rotation.z = (R() - .5) * .14; m.castShadow = true; g.add(m);
    if (k === 0) for (let i = 0; i < 9; i++) { const p = tuft(x, z, h, s, i); puff(pinkB, R, p.x, p.y, p.z, s * .46, s * .3, s * .46, 190, .62, D1, D2); }
    if (k === 2) for (let i = 0; i < 7; i++) { const t = i / 6; puff(leaves, R, x + (R() - .5) * .8, y + h * mix(.28, 1, t), z + (R() - .5) * .8, s * mix(.9, .25, t), h * .1, s * mix(.9, .25, t), 130, 1.0, P1, P2); }
    if (k === 1) { // willow: hanging strands
      const o = new THREE.Object3D(), c = C('#fff'), q = V(0, 0, 0);
      for (let i = 0; i < 260; i++) {
        const a = R() * 6.28, d = Math.sqrt(R()) * s, top = y + h * (1 - .28 * (d / s) ** 2), L = h * mix(.35, .72, R());
        for (let t = 0; t < 1; t += .13) {
          o.position.set(x + Math.cos(a) * (d + t * .35), top - t * L, z + Math.sin(a) * (d + t * .35)); o.rotation.set((R() - .5) * .5, R() * 6.28, 0); o.scale.set(.34, 1.1, 1); o.updateMatrix();
          leaves.add(o.matrix, c.copy(W1).lerp(W2, clamp(mix(.95, .25, t) * mix(.6, 1.1, R()))), q.set(Math.cos(a), .5, Math.sin(a)).normalize());
        }
      }
    }
  }
  g.add(leaves.buildTiles(card, foliage({ map: leafTexture(70, true), alphaTest: .4, glow: .35, wrap: .4, wind: 'leaf' }), {}, 0), pinkB.buildTiles(card, foliage({ map: blossomTex, alphaTest: .4, glow: .45, wrap: .5, soft: .35, wind: 'leaf', snow: .8 }), {}, 0));
}

function ferns(g) {
  const tex = canvasTexture(128, (c, W, H) => {
    c.fillStyle = '#fff'; c.fillRect(W / 2 - 2, 0, 4, H);
    for (let i = 0; i < 30; i++) {
      const t = i / 30, y = H - 6 - t * (H - 12), l = W * .47 * Math.pow(Math.sin(Math.PI * (t * .82 + .14)), .8);
      for (const s of [-1, 1]) { c.beginPath(); c.moveTo(W / 2, y + 4); c.quadraticCurveTo(W / 2 + s * l * .6, y - 5, W / 2 + s * l, y - 14); c.quadraticCurveTo(W / 2 + s * l * .5, y + 6, W / 2, y - 4); c.fill(); }
    }
  }, 512);
  const geo = new THREE.PlaneGeometry(.26, 1, 1, 8).translate(0, .5, 0), p = geo.attributes.position, col = [];
  for (let i = 0; i < p.count; i++) { const t = p.getY(i); p.setY(i, Math.sin(t * 2.0) * .62); p.setZ(i, (1 - Math.cos(t * 2.0)) * .62); const k = mix(.6, 1.15, t); col.push(k, k, k * .9); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const R = rng(9), b = new Batch(), o = new THREE.Object3D(), c = C('#fff'), A = C('#4f7f35'), B = C('#a9c24f'); o.rotation.order = 'YXZ';
  [[2.3, 2.0, .9], [3.9, .2, 1.15], [3.7, 1.35, .95], [-3.9, 3.3, 1], [-1.9, 2.1, .7], [2.2, -2.5, .9], [-5.2, 2.3, 1.05], [-1.3, 5.2, .7], [-4.9, 7.2, .95], [1.0, 3.9, .7], [-7.8, 2.3, 1.1], [1.6, 1.2, .6]].forEach(([x, z, s]) => {
    for (let i = 0; i < 22; i++) {
      const a = i * 2.4 + R(); o.position.set(x + Math.sin(a) * .05, height(x, z) - .02, z + Math.cos(a) * .05);
      o.rotation.set(mix(-.25, .35, i / 22), a, 0); o.scale.setScalar(s * mix(.75, 1.15, R())); o.updateMatrix(); b.add(o.matrix, c.copy(A).lerp(B, R()));
    }
  });
  g.add(b.build(geo, foliage({ map: tex, alphaTest: .4, up: true, vertexColors: true, glow: .4, wrap: .4, wind: 'blade', snow: .6 })));
}

function reeds(g) {
  const geo = new THREE.PlaneGeometry(.045, 1, 1, 5).translate(0, .5, 0), p = geo.attributes.position, col = [];
  for (let i = 0; i < p.count; i++) { const t = p.getY(i); p.setX(i, p.getX(i) * (1 - t ** 3)); p.setZ(i, t * t * .28); const k = mix(.55, 1.2, t); col.push(k, k, k); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const R = rng(15), b = new Batch(), o = new THREE.Object3D(), c = C('#fff'), A = C('#4d8a3c'), B = C('#a6cc55');
  [[4.75, .3], [4.95, -.7], [3.9, -2.6], [3.4, 2.75], [4.2, -7], [15.8, -10], [16.2, -7], [16.8, -14], [-2.4, 7.5], [5.4, -14], [-7.6, 14], [-8.2, 19], [-5.5, 25.5], [4, 31.5], [14, 36.5], [21, 32], [24, 24], [23.6, 14], [20.8, 4]].forEach(([x, z]) => {
    for (let i = 0; i < 60; i++) {
      const px = x + (R() - .5) * 1.0, pz = z + (R() - .5) * .9;
      o.position.set(px, Math.max(height(px, pz), -.3), pz); o.rotation.set((R() - .5) * .2, R() * 6.28, (R() - .5) * .2); o.scale.set(1, mix(.45, .95, R()), 1); o.updateMatrix(); b.add(o.matrix, c.copy(A).lerp(B, R()));
    }
  });
  const mat = foliage({ up: true, vertexColors: true, glow: .4, wrap: .4, wind: 'blade', snow: .6 }); g.add(b.build(geo, mat));
  // The same tall grass in loose tufts over the meadow, twice as many blades as along the water.
  const Q = rng(63), land = new Batch(), want = b.count * 2;
  while (land.count < want) {
    const a = Q() * 6.283, close = Q() < .5, far = close ? mix(2.6, 11, Math.pow(Q(), .7)) : mix(8, 21, Q()), x = Math.cos(a) * far, z = Math.sin(a) * far, n = 6 + Q() * Q() * 34, wide = mix(.18, .62, Q()), tall = mix(.55, 1, Q());
    if (shoreDist(x, z) < .5 || pathDist(x, z) < .95 || fbm(x * .3 + 20, z * .3) < (close ? .30 : .42)) continue; // thicker in some places, bare in others
    for (let i = 0; i < n && land.count < want; i++) {
      const t = Q() * 6.283, d = Math.sqrt(Q()) * wide, px = x + Math.cos(t) * d, pz = z + Math.sin(t) * d; if (pathDist(px, pz) < .6) continue;
      o.position.set(px, height(px, pz) - .02, pz); o.rotation.set((Q() - .5) * .3, Q() * 6.28, (Q() - .5) * .3); o.scale.set(1, tall * mix(.4, .85, Q()) * (1.1 - .4 * d / wide), 1); o.updateMatrix(); land.add(o.matrix, c.copy(A).lerp(B, Q()));
    }
  }
  const m = land.buildTiles(geo, mat, {}, 14); m.children.forEach(t => t.layers.set(1)); m.name = 'tufts'; g.add(m); // layer 1: not in the reflection
}

// Three rings of misty hills, joined without a seam behind the viewer.
function hills(g) {
  [[62, 12, '#7d9a7c', 1], [95, 23, '#8fa3a0', 2], [150, 44, '#9aa6bd', 3]].forEach(([r, h, col, s]) => {
    const N = 720, pos = [], nor = [], idx = [], top = [], ridge = t => fbm(t * 1.5 + s * 5.3 + 20, s) + .05 * noise(t * 50 + 400, s);
    for (let i = 0; i <= N; i++) {
      const t = (i / N * 2 - 1) * Math.PI, w = smooth(2.3, Math.PI, Math.abs(t)) * .5, y = h * (.25 + .95 * mix(ridge(t), ridge(t - Math.sign(t) * Math.PI * 2), w));
      const x = Math.sin(t), z = -Math.cos(t); pos.push(x * r, -4, z * r, x * r, y, z * r); nor.push(-x, 0, -z, -x, 0, -z); top.push(y, y);
      if (i < N) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); geo.setIndex(idx); geo.setAttribute('aTop', new THREE.Float32BufferAttribute(top, 1));
    const mat = new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: .25 }); mat.userData.snow = 0; // haze does most of the colouring
    // Snow caps: deepest on the highest peaks, running down in broken tongues. Laid over the haze, or it would swallow them.
    mat.customProgramCacheKey = () => 'hill' + s;
    mat.onBeforeCompile = p => {
      p.vertexShader = p.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTop; varying vec4 vHill;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHill = vec4(position, aTop);');
      p.fragmentShader = p.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vHill; uniform vec3 uAmb;').replace('#include <fog_fragment>', `#include <fog_fragment>
        if (uSnow > .001) {
          // Noise in real metres on the slope, from two sides so there is no seam and no stretching.
          float down = vHill.w-vHill.y, side = smoothstep(.45,.55,abs(vHill.x)/(abs(vHill.x)+abs(vHill.z)));
          vec2 qa = vec2(vHill.x, vHill.y*.8)*${(7 / h).toFixed(3)}, qb = vec2(vHill.z+90., vHill.y*.8)*${(7 / h).toFixed(3)}, lit = vec2(.16,-.20);
          float big = mix(snowFb(qa), snowFb(qb), side), mid = mix(snowFb(qa*2.7), snowFb(qb*2.7), side), low = mix(snowFb(qa*2.7+lit), snowFb(qb*2.7+lit), side), fine = mix(snowFb(qa*9.), snowFb(qb*9.), side);
          // Solid white on the summits; towards the snowline it breaks into spurs, gullies and bare rock. Low shoulders get only a dusting.
          float reach = ${h.toFixed(1)}*(.05+.21*smoothstep(.40,.95,vHill.w/${h.toFixed(1)}))*uSnow, left = 1.-down/max(reach*(.55+.9*big),.01);
          float cap = smoothstep(.0,.16, left+((1.-abs(mid*2.-1.))-.72)*1.15*(1.-left*.75)+(fine-.5)*.7*(1.-left*.6))*smoothstep(-.9,-.3,left)*smoothstep(0.,.2,uSnow);
          float relief = clamp(.98+(mid-low)*.55+(big-.5)*.25, .82, 1.08);
          gl_FragColor.rgb *= mix(vec3(1.), vec3(.80,.84,.90)+(mid-.5)*.16, uSnow); // bare slopes, darker against the white
          gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(.84,.90,1.)*uAmb*relief, cap*${[.85, .80, .72][s - 1]});
        }`);
    };
    g.add(new THREE.Mesh(geo, mat));
  });
}

// Petals caught in the air.
function airPetals(g) {
  const R = rng(63), b = new Batch(), o = new THREE.Object3D(), c = C('#fff');
  const geo = new THREE.CircleGeometry(1, 8).scale(1, .7, 1), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getX(i) ** 2 * .35);
  geo.computeVertexNormals();
  for (let i = 0; i < 420; i++) {
    o.position.set(mix(-9, 11, R()), mix(.2, 7, R()), mix(-6, 9.5, R())); o.rotation.set(R() * 6.28, R() * 6.28, R() * 6.28); o.scale.setScalar(mix(.03, .055, R())); o.updateMatrix();
    b.add(o.matrix, c.set(R() < .5 ? '#ffc6d4' : '#ffe3e8'));
  }
  g.add(b.build(geo, foliage({ up: true, glow: .7, wind: 'fall', snow: 0 }), { cast: false, cull: false }));
}

// Fireflies over the grass, only after dark.
function fireflies(g) {
  const R = rng(90), p = [], n = 70;
  for (let i = 0; i < n; i++) { const x = mix(-9, 6.5, R()), z = mix(-5, 7, R()); p.push(x, Math.max(0, height(x, z)) + mix(.3, 1.7, R()), z); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const m = new THREE.Points(geo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: TIME, uNight: SKY.uNight, uPx: { value: 700 } },
    vertexShader: `uniform float uTime, uPx; varying float vA; void main(){ float k = position.x*7.3+position.z*3.1; vec3 q = position+vec3(sin(uTime*.31+k)*.7, sin(uTime*.43+k*1.7)*.3, cos(uTime*.27+k*1.3)*.7);
      vA = pow(max(sin(uTime*(.7+.4*fract(k))+k*2.),0.),2.); vec4 e = modelViewMatrix*vec4(q,1.); gl_Position = projectionMatrix*e; gl_PointSize = uPx*.16/-e.z; }`,
    fragmentShader: `uniform float uNight; varying float vA; void main(){ float d = length(gl_PointCoord-.5)*2.; float a = exp(-d*d*7.)*.6+smoothstep(.22,.08,d)*1.6; gl_FragColor = vec4(vec3(.95,1.,.35)*a*vA*uNight*smoothstep(1.,.7,d),1.); }` }));
  m.frustumCulled = false; g.add(m); g.userData.flies = m.material.uniforms.uPx;
}

export function makeProps(blossomTex) {
  const g = new THREE.Group();
  rocks(g); lantern(g); shrubs(g, blossomTex); ferns(g); reeds(g); hills(g); airPetals(g); fireflies(g); stoneMat.userData.merge = true; mergeStill(g);
  return g;
}
