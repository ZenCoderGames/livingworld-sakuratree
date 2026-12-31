import * as THREE from 'three';
import { rng, noise, mix, smooth, clamp, canvasTexture, Batch } from './util.js';
import { foliage, windShadow, SUN } from './sky.js';
import { meltWood, barkMaterial } from './wood.js';
import { height } from './ground.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Hand-placed limbs after the reference picture. r = radius at the start and end.
const LIMBS = [
  { r: [.50, .33], p: [[-.12, -.15, 0], [.02, .7, .02], [.16, 1.6, 0], [.05, 2.5, 0], [.12, 3.0, -.05]] },
  { r: [.29, .05], p: [[.06, 2.3, 0], [-.75, 3.35, .2], [-2.1, 4.25, .35], [-3.9, 4.7, .3], [-5.9, 4.6, .6]] },
  { r: [.27, .05], p: [[.1, 2.8, 0], [.55, 3.9, -.2], [.62, 5.2, -.3], [.2, 6.6, 0], [.5, 8.1, .1]] },
  { r: [.21, .04], p: [[.5, 3.7, -.15], [1.7, 4.7, .3], [3.1, 5.3, .2], [4.7, 6.2, .5], [6.0, 6.4, .6]] },
  { r: [.25, .035], p: [[.14, 2.0, .05], [1.1, 2.85, .5], [2.5, 3.35, .9], [4.1, 3.3, 1.3], [5.7, 2.75, 1.6], [6.9, 1.95, 1.8]] },
  { r: [.20, .04], p: [[.08, 2.7, 0], [-.5, 3.9, -1.4], [-1.3, 5.0, -2.9], [-1.9, 5.5, -4.5]] },
  { r: [.18, .04], p: [[.02, 2.5, .1], [-.7, 3.8, 1.2], [-1.7, 4.7, 2.4], [-2.6, 4.9, 3.6]] },
  { r: [.19, .04], p: [[.12, 2.9, 0], [1.2, 4.1, -1.4], [2.6, 5.0, -2.7], [4.1, 5.2, -3.8]] },
  { r: [.18, .04], p: [[.6, 4.4, -.25], [-.6, 5.7, -.4], [-1.9, 6.7, -.2], [-3.3, 7.1, .3]] },
  { r: [.15, .04], p: [[.5, 5.5, -.2], [1.6, 6.5, .2], [2.8, 7.3, .2], [3.9, 7.6, .4]] },
  { r: [.15, .04], p: [[-.9, 3.5, .2], [-1.9, 4.9, -.5], [-3.2, 5.9, -.9], [-4.9, 6.3, -1.0]] },
  { r: [.13, .04], p: [[.5, 5.9, -.2], [-.2, 7.0, .5], [-1.2, 7.9, .7], [-1.9, 8.2, .8]] },
  { r: [.13, .04], p: [[1.9, 4.75, .3], [2.9, 5.0, 1.3], [4.2, 5.0, 2.0], [5.6, 4.6, 2.3]] },
  { r: [.12, .04], p: [[2.6, 5.1, .2], [3.7, 6.3, -.6], [4.7, 7.2, -1.0]] },
  { r: [.14, .04], p: [[.55, 4.1, -.1], [1.0, 5.1, 1.2], [1.5, 5.8, 2.4], [1.9, 5.9, 3.5]] },
];

// Places to stand: along the top of the open limbs, and on the outer blossoms facing the viewer.
export function perchSpots(anchors = []) {
  const out = [], base = height(0, 0) - .1;
  LIMBS.forEach((L, li) => {
    if (!li) return;
    const c = new THREE.CatmullRomCurve3(L.p.map(a => V(...a))), n = Math.round(c.getLength() / .5);
    for (let i = 0; i <= n; i++) {
      const t = i / n; if (t < .24 || t > .6) continue;
      const q = c.getPointAt(t), tan = c.getTangentAt(t); if (q.z < -1.2 || Math.abs(tan.y) > .8) continue;
      q.y += mix(L.r[0], L.r[1], Math.pow(t, .8)) / Math.max(.6, Math.hypot(tan.x, tan.z)) + base;
      out.push({ p: q, limb: li });
    }
  });
  // Topmost twigs only, so the bird sits on the crown and not inside it.
  const tops = [];
  for (const a of [...anchors].sort((a, b) => b.y - a.y)) {
    if (a.z < -.8 || tops.some(q => Math.hypot(q.x - a.x, q.z - a.z) < .9)) continue;
    tops.push(a); out.push({ p: V(a.x, a.y + .3 + base, a.z), limb: 'top' });
  }
  return out;
}

// skip: length at the start already covered by the melted trunk.
function tube(curve, r0, r1, segs, sides, seed = 0) {
  const pos = [], idx = [], grain = [], fr = curve.computeFrenetFrames(segs), q = V(0, 0, 0), n = V(0, 0, 0), len = curve.getLength();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; curve.getPointAt(t, q);
    const collar = 1 + .38 * Math.exp(-t * len / (r0 * 1.6)); // swells where it joins its parent
    const r = mix(r0, r1, Math.pow(t, .8)) * collar * Math.sqrt(clamp((1 - t) * 14 + .004)); // rounds off at the tip
    for (let j = 0; j <= sides; j++) {
      const a = j / sides * Math.PI * 2, ja = j % sides, k = r * (r0 > .1 ? 1 + .09 * (noise(ja * .9 + seed, t * len * 1.6) - .5) + .035 * Math.sin(a * 3 + t * 5 + seed) : 1);
      n.copy(fr.normals[i]).multiplyScalar(Math.cos(a) * k).addScaledVector(fr.binormals[i], Math.sin(a) * k);
      pos.push(q.x + n.x, q.y + n.y, q.z + n.z); grain.push(n.x, n.y, n.z, t * len);
      if (i < segs && j < sides) { const c = i * (sides + 1) + j, d = c + sides + 1; idx.push(c, c + 1, d, d, c + 1, d + 1); }
    }
  }
  return { pos, idx, grain };
}

// A spray of overlapping five-petal flowers, painted large so that each one reads at a distance.
export function blossomTexture() {
  return canvasTexture(1024, (g, S) => {
    const R = rng(3);
    const petal = r => { g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-r * .30, -r * .22, -r * .66, -r * .62, -r * .34, -r * .95); g.quadraticCurveTo(-r * .14, -r * 1.06, 0, -r * .86); g.quadraticCurveTo(r * .14, -r * 1.06, r * .34, -r * .95); g.bezierCurveTo(r * .66, -r * .62, r * .30, -r * .22, 0, 0); };
    const N = 15, fl = [];
    for (let i = 0; i < N; i++) { const a = i * 2.4 + .4, d = Math.sqrt((i + .2) / N) * S * .365; fl.push([S / 2 + Math.cos(a) * d + (R() - .5) * 40, S / 2 + Math.sin(a) * d + (R() - .5) * 40]); }
    fl.reverse().forEach(([x, y], i) => {
      const r = S * mix(.108, .142, R()), top = i / N, l = mix(91, 98, top), h = mix(339, 349, R());
      // Soft shade on the flowers beneath, never past the outline of the spray.
      if (i > 2) { g.save(); g.globalCompositeOperation = 'source-atop'; const sh = g.createRadialGradient(x, y + r * .15, r * .5, x, y + r * .15, r * 1.35); sh.addColorStop(0, 'rgba(214,110,148,.30)'); sh.addColorStop(1, 'rgba(196,84,126,0)'); g.fillStyle = sh; g.fillRect(x - r * 2, y - r * 2, r * 4, r * 4); g.restore(); }
      g.save(); g.translate(x, y); g.rotate(R() * 6.28); g.scale(1, mix(.72, 1, R()));
      for (let k = 0; k < 5; k++) {
        const gr = g.createRadialGradient(0, 0, r * .05, 0, 0, r); gr.addColorStop(0, `hsl(${h - 4} 66% ${l - 11}%)`); gr.addColorStop(.35, `hsl(${h} 70% ${l - 4}%)`); gr.addColorStop(.8, `hsl(${h} 80% ${l}%)`); gr.addColorStop(1, `hsl(${h} 90% ${Math.min(99, l + 1)}%)`);
        g.fillStyle = gr; petal(r); g.fill();
        g.strokeStyle = `hsla(${h - 6} 60% ${l - 22}% / .35)`; g.lineWidth = r * .022; g.stroke();
        g.strokeStyle = `hsla(${h - 4} 60% ${l - 18}% / .22)`; g.lineWidth = r * .014; for (const v of [-.18, 0, .18]) { g.beginPath(); g.moveTo(0, -r * .15); g.quadraticCurveTo(v * r * .8, -r * .45, v * r * 1.3, -r * .76); g.stroke(); }
        g.rotate(Math.PI * 2 / 5);
      }
      const c = g.createRadialGradient(0, 0, 0, 0, 0, r * .26); c.addColorStop(0, 'rgba(222,110,146,.55)'); c.addColorStop(1, 'rgba(222,110,146,0)'); g.fillStyle = c; g.beginPath(); g.arc(0, 0, r * .26, 0, 7); g.fill();
      for (let k = 0; k < 9; k++) { const a = k * .698 + R() * .3, q = r * mix(.24, .38, R()); g.strokeStyle = 'rgba(255,240,235,.75)'; g.lineWidth = r * .02; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * q, Math.sin(a) * q); g.stroke(); g.fillStyle = '#ffd98a'; g.beginPath(); g.arc(Math.cos(a) * q, Math.sin(a) * q, r * .034, 0, 7); g.fill(); }
      g.restore();
    });
  });
}

export function makeTree(blossomTex) {
  const R = rng(21), g = new THREE.Group();
  const P = [], I = [], G = [], anchors = [];
  const LP = [], LI = [], LG = []; // a light copy of the wood, for the lake's mirror and for casting shadows
  const pushLow = t => { const o = LP.length / 3; for (const v of t.pos) LP.push(v); for (const v of t.grain) LG.push(v); for (const i of t.idx) LI.push(i + o); };
  const push = t => { const o = P.length / 3; for (const v of t.pos) P.push(v); for (const v of t.grain) G.push(v); for (const i of t.idx) I.push(i + o); };
  const branch = (start, dir, len, r, level) => {
    const pts = [start.clone()], d = dir.clone().normalize(), p = start.clone(), n = 4;
    for (let i = 0; i < n; i++) {
      d.add(V((R() - .5) * .55, (R() - .5) * .4 + (level === 1 ? .05 : -.12), (R() - .5) * .55)).normalize();
      p.addScaledVector(d, len / n); pts.push(p.clone());
    }
    const c = new THREE.CatmullRomCurve3(pts);
    push(tube(c, r, r * .25, level === 1 ? 9 : 5, level === 1 ? 7 : 4)); pushLow(tube(c, r, r * .25, level === 1 ? 4 : 3, 3));
    if (level === 1) {
      const k = Math.round(len * 3.4);
      for (let i = 0; i < k; i++) {
        const t = mix(.22, 1, (i + R() * .8) / k), q = c.getPointAt(Math.min(t, 1)), tan = c.getTangentAt(Math.min(t, 1));
        branch(q, tan.multiplyScalar(.7).add(V((R() - .5) * 1.9, (R() - .35) * 1.2, (R() - .5) * 1.9)), len * mix(.3, .5, R()), r * .42, 2);
      }
    } else for (let t = .25; t <= 1; t += .25) anchors.push(c.getPointAt(t));
  };
  LIMBS.forEach((L, li) => {
    const c = new THREE.CatmullRomCurve3(L.p.map(a => V(...a))), len = c.getLength();
    if (!li) return;
    push(tube(c, L.r[0], L.r[1], 60, 16, li * 3.7)); pushLow(tube(c, L.r[0], L.r[1], 22, 7, li * 3.7));
    const k = Math.round(len * 2.9);
    for (let i = 0; i < k; i++) {
      const t = Math.min(1, mix(.36, 1.02, i / (k - 1))), q = c.getPointAt(t), tan = c.getTangentAt(t);
      const out = V((R() - .5) * 2, li === 4 ? (R() - .55) : (R() - .22) * 1.3, (R() - .5) * 2).addScaledVector(tan, .75);
      branch(q, out, mix(2.1, 1.15, t) * mix(.75, 1.25, R()), mix(L.r[0], L.r[1], t) * .42 + .008, 1);
    }
  });
  // Trunk, roots and limb starts as one body.
  const parts = LIMBS.flatMap((L, li) => {
    const c = new THREE.CatmullRomCurve3(L.p.map(a => V(...a))), len = c.getLength(); if (li && c.getPointAt(0).distanceTo(V(.1, 2.6, 0)) > .9) return [];
    const end = li ? 1.45 : len, n = Math.ceil(end / .11), pts = [], r = [];
    for (let i = 0; i <= n; i++) {
      const s = i / n * end, q = c.getPointAt(s / len); pts.push(q);
      let k = mix(L.r[0], L.r[1], Math.pow(s / len, .8)); if (li) k *= 1.03 - .22 * smooth(end - .35, end, s); else k *= 1 + .42 * Math.exp(-Math.max(q.y, 0) * 2.4);
      r.push(k);
    }
    return [{ pts, r, blend: li ? .30 : .2 }];
  });
  for (let i = 0; i < 8; i++) { // roots
    const a = i * .785 + (R() - .5) * .45, l = mix(1.0, 1.75, R()), bend = (R() - .5) * .9, pts = [], r = [];
    for (let k = 0; k <= 9; k++) { const t = k / 9, d = .22 + t * l, w = a + bend * t; pts.push(V(Math.cos(w) * d - .1, mix(.52, -.02, Math.pow(t, .55)) + height(Math.cos(w) * d, Math.sin(w) * d) - height(0, 0) - t * .08 + .06, Math.sin(w) * d)); r.push(mix(.19, .035, Math.pow(t, .7))); }
    parts.push({ pts, r, blend: .26, start: i * 3 });
  }
  const body = meltWood(parts); push(body); pushLow(thin(body, .12));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('aGrain', new THREE.Float32BufferAttribute(G, 4)); geo.setIndex(I); geo.computeVertexNormals();
  const wm = windShadow(new THREE.Mesh(geo, barkMaterial()), 'wood');
  wm.receiveShadow = true; wm.layers.set(1);
  const lowGeo = new THREE.BufferGeometry(); lowGeo.setAttribute('position', new THREE.Float32BufferAttribute(LP, 3)); lowGeo.setAttribute('aGrain', new THREE.Float32BufferAttribute(LG, 4)); lowGeo.setIndex(LI); lowGeo.computeVertexNormals();
  const low = windShadow(new THREE.Mesh(lowGeo, wm.material), 'wood'); low.castShadow = low.receiveShadow = true; low.layers.set(2);
  g.position.y = height(0, 0) - .1;
  const perches = perchSpots(anchors);
  const spots = perches.filter(p => p.limb !== 'top').map(p => p.p.clone().sub(g.position));
  g.add(wm, low, blossoms(anchors, blossomTex, spots));
  g.userData.perches = perches;
  g.userData.anchors = anchors;
  return g;
}

// Simplify a mesh by joining all points that share a small cube.
function thin({ pos, idx, grain }, cell) {
  const ids = new Map(), to = [], P = [], G = [], n = [], I = [];
  for (let v = 0; v < pos.length / 3; v++) {
    const k = [0, 1, 2].map(c => Math.floor(pos[v * 3 + c] / cell)).join(); let i = ids.get(k); if (i === undefined) { ids.set(k, i = n.length); n.push(0); P.push(0, 0, 0); G.push(0, 0, 0, 0); }
    to[v] = i; n[i]++; for (let c = 0; c < 3; c++) P[i * 3 + c] += pos[v * 3 + c]; for (let c = 0; c < 4; c++) G[i * 4 + c] += grain[v * 4 + c];
  }
  for (let i = 0; i < n.length; i++) { for (let c = 0; c < 3; c++) P[i * 3 + c] /= n[i]; for (let c = 0; c < 4; c++) G[i * 4 + c] /= n[i]; }
  for (let t = 0; t < idx.length; t += 3) { const a = to[idx[t]], b = to[idx[t + 1]], c = to[idx[t + 2]]; if (a !== b && b !== c && a !== c) I.push(a, b, c); }
  return { pos: P, idx: I, grain: G };
}

// Keep a small window open in front of each landing spot, so perched birds can be seen.
const VIEW = V(.2, .02, .98).normalize();
function hides(q, spots) {
  for (const s of spots) {
    const x = q.x - s.x, y = q.y - s.y - .12, z = q.z - s.z, k = clamp(x * VIEW.x + y * VIEW.y + z * VIEW.z, 0, 1.2);
    if ((x - VIEW.x * k) ** 2 + (y - VIEW.y * k) ** 2 + (z - VIEW.z * k) ** 2 < .042) return true;
  }
  return false;
}

function blossoms(anchors, map, spots) {
  const R = rng(56), b = new Batch(), o = new THREE.Object3D(), n = V(0, 0, 0), q = V(0, 0, 0), mid = V(.4, 4.6, 0), c = new THREE.Color();
  const deep = new THREE.Color('#e88fb0'), pink = new THREE.Color('#fabccd'), pale = new THREE.Color('#fff0f2');
  for (const a of anchors) {
    if (R() < .14) continue;
    const k = 5 + (R() * 3 | 0), tone = R();
    for (let i = 0; i < k; i++) {
      n.set(R() - .5, R() - .5, R() - .5).normalize(); q.copy(a).addScaledVector(n, mix(.03, .34, R()));
      if (hides(q, spots)) continue;
      o.position.copy(q); o.rotation.set(R() * 6.28, R() * 6.28, R() * 6.28); o.scale.setScalar(mix(.30, .50, R())); o.updateMatrix();
      // Colour and shading come from the place in the crown, not from the single spray.
      const out = V(q.x - mid.x, (q.y - mid.y) * 1.6, q.z - mid.z), edge = clamp(out.length() / 6.2);
      out.normalize().multiplyScalar(.8).addScaledVector(n, .75).normalize();
      const lit = clamp(.5 + .5 * out.dot(SUN)) * .6 + smooth(.35, 1, edge) * .4;
      c.copy(deep).lerp(pink, smooth(.1, .5, lit)).lerp(pale, smooth(.45, .95, lit) * mix(.5, 1, tone)).multiplyScalar(mix(.92, 1.06, R()));
      b.add(o.matrix, c, out);
    }
  }
  return windShadow(b.build(new THREE.PlaneGeometry(1, 1), foliage({ map, alphaTest: .42, glow: .5, wrap: .5, soft: .42, wind: 'blossom', snow: .72 })), 'blossom', map, .42);
}
