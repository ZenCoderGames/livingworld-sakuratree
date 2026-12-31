import * as THREE from 'three';
import { rng, mix, clamp, smooth, noise } from './util.js';
import { banks, shoreDist } from './ground.js';
import { SKY } from './daylight.js';
import { TIME, WIND, EYE } from './wind.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), C = h => new THREE.Color(h);
export const WAKES = Array.from({ length: 4 }, () => new THREE.Vector4()); // x, z, heading times size; read by the water

// ---- Swans: smooth bodies drawn through a row of rings. ring: [y, z, half width, half height, colour above, colour below, x] ----
function loft(rings, sides = 14) {
  const pos = [], col = [], idx = [], c = C('#fff');
  rings.forEach(([y, z, rx, ry, up, low = up, x = 0], i) => {
    const a = rings[Math.max(0, i - 1)], b = rings[Math.min(rings.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ty = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l;
    for (let j = 0; j < sides; j++) {
      const t = j / sides * Math.PI * 2, u = Math.sin(t); c.copy(C(low)).lerp(C(up), smooth(-.35, .25, u));
      pos.push(x + Math.cos(t) * rx, y + u * ry * tz, z - u * ry * ty); col.push(c.r, c.g, c.b);
      if (i) { const k = (i - 1) * sides, n = (j + 1) % sides; idx.push(k + j, k + n, k + sides + j, k + sides + j, k + n, k + sides + n); }
    }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function join(list) {
  const pos = [], nor = [], col = [], idx = []; let at = 0;
  for (const g of list) { pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); col.push(...g.attributes.color.array); for (const i of g.index.array) idx.push(i + at); at += g.attributes.position.count; }
  const g = new THREE.BufferGeometry(); for (const [n, a] of [['position', pos], ['normal', nor], ['color', col]]) g.setAttribute(n, new THREE.Float32BufferAttribute(a, 3)); g.setIndex(idx); return g;
}
const eyes = (y, z, x, r) => [-1, 1].map(s => loft([[y, z - r, .001, .001, '#15110f', '#15110f', s * x], [y, z, r, r, '#15110f', '#15110f', s * x], [y, z + r, .001, .001, '#15110f', '#15110f', s * x]], 6));

function swan(grey) {
  const w = grey ? '#b9aea6' : '#fffdf8', s = grey ? '#9a8f88' : '#e9e3e6', bill = grey ? '#6b5f5c' : '#e8803a', k = '#2a2326';
  const body = [loft([[.33, -.80, .01, .008, w], [.29, -.68, .09, .035, w, s], [.21, -.50, .20, .11, w, s], [.14, -.28, .29, .20, w, s], [.11, 0, .33, .24, w, s], [.10, .28, .28, .22, w, s], [.12, .46, .17, .16, w, s], [.13, .56, .03, .04, w, s]], 18)];
  if (!grey) for (const m of [-1, 1]) for (const [lift, back, out] of [[0, 0, 0], [.07, -.05, -.05]]) // folded wings, held a little raised
    body.push(loft([[.42 + lift, -.72 + back, .012, .01, w, s, m * (.07 + out)], [.38 + lift, -.52 + back, .07, .08, w, s, m * (.14 + out)], [.32 + lift, -.24, .10, .14, w, s, m * (.20 + out)], [.27 + lift * .8, .06, .10, .14, w, s, m * (.21 + out)], [.22 + lift * .5, .28, .05, .08, w, s, m * (.17 + out)], [.19, .38, .01, .01, w, s, m * .13]], 10));
  const neck = [loft([[-.06, -.04, .11, .10, w, s], [.10, .06, .095, .09, w, s], [.24, .11, .072, .07, w, s], [.38, .09, .056, .055, w, s], [.52, .03, .049, .048, w, s], [.66, .0, .046, .046, w, s], [.78, .03, .048, .048, w, s], [.85, .10, .058, .056, w, s], [.855, .17, .058, .055, w, s], [.835, .225, .044, .042, w, s], [.82, .25, .036, .036, k], [.805, .28, .032, .030, bill], [.775, .35, .030, .020, bill], [.75, .41, .022, .012, bill], [.742, .43, .002, .002, k]], 12), ...eyes(.868, .185, .05, .011)];
  return { body: join(body), neck: join(neck), at: [.16, .44] };
}
// Down one side of the lake and slowly back up the other.
function route() {
  const zs = [-24, -16, -8, 0, 8, 16, 23, 29], at = (z, u) => { const [l, r] = banks(z); return V(mix(l + 1.6, r - 1.6, u), 0, z); };
  return new THREE.CatmullRomCurve3([...zs.map(z => at(z, .40)), ...zs.reverse().map(z => at(z, .76))], true);
}

// 1 when the animals are out, 0 while snow falls or lies.
let out = 1;
function here(dt) { const to = SKY.uFall.value > .04 || SKY.uSnow.value > .12 ? 0 : 1; out = to > out ? Math.min(1, out + dt / 5) : Math.max(0, out - dt / 3.5); return smooth(0, 1, out); }

function swans(g) {
  const way = route(), long = way.getLength(), R = rng(63), mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uAmb;').replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, diffuseColor.rgb*uAmb, .42);\n#include <opaque_fragment>'); };
  mat.customProgramCacheKey = () => 'swan'; mat.userData.snow = .25;
  const kinds = { swan: swan(), cygnet: swan(true) };
  // [kind, size, metres behind the leader, metres to the side], group by group; start = share of the loop already swum
  const groups = [{ start: .20, pace: .34, who: [['swan', 1.35, 0, 0], ['swan', 1.25, 1.9, 1.1], ['cygnet', .72, 3.1, .1], ['cygnet', .68, 3.9, .7]] }];
  const flock = [];
  for (const G of groups) { G.s = G.start * long; for (const [kind, size, back, side] of G.who) {
    const k = kinds[kind], o = new THREE.Group(), body = new THREE.Mesh(k.body, mat), neck = new THREE.Mesh(k.neck, mat); neck.position.set(0, ...k.at); for (const m of [body, neck]) { m.castShadow = true; o.add(m); }
    o.scale.setScalar(size); o.rotation.order = 'YXZ'; g.add(o); flock.push({ G, o, neck, size, back, side, id: flock.length, yaw: null, dip: 0, look: 0, next: 4 + R() * 14, until: 0, act: 0 });
  } }
  const p = V(), tan = V(), view = new THREE.Frustum(), vm = new THREE.Matrix4(), ball = new THREE.Sphere(); let away = false;
  return (dt, t, camera) => {
    // When it snows they swim off at a brisker pace. They only ever leave, or come back, while nobody can see them.
    const snowy = SKY.uFall.value > .04 || SKY.uSnow.value > .12; let seen = false;
    if (camera && snowy !== away) { camera.updateMatrixWorld(); view.setFromProjectionMatrix(vm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); seen = flock.some(b => view.intersectsSphere(ball.set(b.o.position, 3))); if (!seen) away = snowy; }
    const show = away ? 0 : 1, haste = snowy ? (away ? 0 : 2.6) : 1;
    const rough = 1 + WIND.gale.value * 1.6;
    for (const G of groups) G.s += dt * G.pace * haste * (1 + .25 * WIND.gale.value) * (.85 + .3 * noise(t * .05, G.start * 40));
    for (const b of flock) {
      const s = (((b.G.s - b.back) / long) % 1 + 1) % 1, w = b.G.s * .12 + b.id * 9; way.getPointAt(s, p); way.getTangentAt(s, tan);
      const off = b.side + (noise(w, b.id) - .5) * 1.5; p.x += tan.z * off; p.z -= tan.x * off;
      const slope = (noise(w + .03, b.id) - noise(w, b.id)) * 1.5 / (.03 / .12), yaw = Math.atan2(tan.x + tan.z * slope, tan.z - tan.x * slope); if (b.yaw === null) b.yaw = yaw;
      let d = yaw - b.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); b.yaw += d * (1 - Math.exp(-dt * 1.2));
      if (t > b.next) { b.act = R() < .5 ? 1 : 2; b.until = t + mix(1.6, 3.6, R()); b.next = b.until + mix(6, 22, R()); b.side2 = R() < .5 ? -1 : 1; } // dips for food, or looks about
      const on = t < b.until && t > 0, ease = 1 - Math.exp(-dt * 2.4); b.dip += ((on && b.act === 1 ? 1 : 0) - b.dip) * ease; b.look += ((on && b.act === 2 ? b.side2 : 0) - b.look) * ease;
      const H = SKY.uHit.value, hd = Math.hypot(p.x - H.x, p.z - H.y) - .2 - 1.25 * Math.pow(Math.max(0, H.z), .85), lift = H.w * .06 * Math.exp(-H.z * .62 - hd * hd * .8) * Math.sin(hd * 2.4 + 1); // the ring from a lightning strike lifts them
      b.o.position.set(p.x, lift + (.012 * Math.sin(t * 1.3 + b.id) * rough - .015) * b.size, p.z);
      b.o.rotation.set(.022 * Math.sin(t * 1.1 + b.id * 2) * rough, b.yaw, .03 * Math.sin(t * .9 + b.id) * rough); b.o.visible = show > .01;
      b.neck.rotation.set(b.dip * 1.75 + .035 * Math.sin(t * 1.2 + b.id), b.look * .8, 0, 'YXZ');
      WAKES[b.id].set(p.x, p.z, Math.sin(b.yaw) * b.size * show, Math.cos(b.yaw) * b.size * show);
    }
  };
}

// ---- Fish: koi seen through the surface. Flat shapes just under the reflections, bending as they swim. ----
function fish(g) {
  const R = rng(29), schools = [[1.5, 12, 5], [9, 3, 4], [13, -9, 4]].map(([x, z, n]) => ({ p: V(x, 0, z), to: V(x, 0, z), v: V(), n, due: 0 })), all = [];
  for (const s of schools) for (let i = 0; i < s.n; i++) all.push({ s, p: V(s.p.x + (R() - .5) * 6, 0, s.p.z + (R() - .5) * 5), v: V(R() - .5, 0, R() - .5).multiplyScalar(.4), yaw: R() * 6, size: mix(1.05, 1.6, R()), beat: R() * 9, ph: R() * 6.28, turn: 0 });
  const n = all.length, geo = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1, 1, 16).rotateX(-Math.PI / 2)); geo.instanceCount = n;
  const aAt = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4), aSwim = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); aAt.setUsage(THREE.DynamicDrawUsage); aSwim.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aAt', aAt); geo.setAttribute('aSwim', aSwim);
  const mat = new THREE.ShaderMaterial({ uniforms: { uTime: TIME, uEye: EYE, uAmb: SKY.uAmb, uShow: { value: 1 }, uRain: SKY.uRain }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // aAt: x, z, heading, length. aSwim: tail beat, bend, depth, number.
    vertexShader: `attribute vec4 aAt, aSwim; uniform vec3 uEye; varying vec2 vQ; varying vec3 vW; varying float vDeep, vId;
      void main(){ float s = .5-position.z; vQ = vec2(position.x*2., s); vDeep = aSwim.z; vId = aSwim.w; // s: 0 at the tail, 1 at the nose
        float back = 1.-s, sway = sin(aSwim.x+s*5.5)*.13*back*back+aSwim.y*back*back; vec3 q = vec3(position.x*.52+sway, 0., (s-.5)*1.15);
        float c = cos(aAt.z), n = sin(aAt.z); vW = vec3(aAt.x+(q.x*c+q.z*n)*aAt.w, .008, aAt.y+(-q.x*n+q.z*c)*aAt.w);
        // Half a metre or more down: drawn where the line of sight to the fish crosses the surface, so it shifts like something below.
        float down = mix(.5,1.2,vDeep); vW.xz += (uEye.xz-vW.xz)*down/(uEye.y+down); gl_Position = projectionMatrix*viewMatrix*vec4(vW,1.); }`,
    fragmentShader: `uniform float uTime, uShow, uRain; uniform vec3 uAmb, uEye; varying vec2 vQ; varying vec3 vW; varying float vDeep, vId;
      float h2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
      void main(){
        // The moving surface bends what lies below it.
        vec2 q = vQ+(vec2(n2(vW.xz*3.1+uTime*.55), n2(vW.xz*3.1-uTime*.5+20.))-.5)*vec2(.55,.15); float s = q.y, x = abs(q.x);
        float t = clamp((s-.20)/.79,0.,1.), head = max((t-.64)/.36,0.), body = mix(.06,.40,smoothstep(0.,.62,t))*pow(max(1.-pow(head,2.3),0.),.5)*step(.18,s), tail = s < .27 ? mix(.52,.07,smoothstep(.0,.25,s))*step(.02+.10*(1.-x*1.8),s) : 0.;
        vec2 f = vec2(x-.44, s-.66+.35*(x-.3)); float fin = 1.-smoothstep(.75,1.1,length(f*vec2(4.2,11.)));
        float soft = mix(.12,.24,vDeep), a = max(smoothstep(-soft*.3,soft,max(body,tail)-x)*step(.001,max(body,tail)), fin*.6);
        float kind = fract(vId*.381966+.13), m = smoothstep(.50,.58,n2(vec2(q.x*1.3+vId*7.,s*4.6+vId*3.)));
        vec3 white = vec3(.98,.93,.86), red = vec3(.93,.30,.10), gold = vec3(.96,.60,.16), ink = vec3(.10,.11,.15);
        vec3 c = kind < .45 ? mix(white, red, m) : kind < .65 ? mix(gold, white, m*.35) : kind < .85 ? mix(red, ink, m*.7) : mix(ink, white, m*.6);
        c *= .82+.30*smoothstep(.34,.0,x); if (s < .24) c = mix(c, white, .35);
        vec3 V = uEye-vW; float d = length(V), see = mix(.72,1.,smoothstep(.06,.34,V.y/d))*smoothstep(48.,24.,d)*uShow*(1.-.35*uRain);
        c = mix(c, vec3(.16,.34,.34), mix(.40,.72,vDeep))*(uAmb*.95+.03); a *= mix(.76,.44,vDeep)*see; if (a < .01) discard;
        gl_FragColor = vec4(c, a);
      }` });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 1; m.layers.set(1); g.add(m);
  const a = V(), deep = (x, z) => -shoreDist(x, z);
  return (dt, t) => {
    mat.uniforms.uShow.value = smooth(0, 1, out); m.visible = out > .01;
    for (const s of schools) {
      if (t > s.due || s.p.distanceTo(s.to) < 1) { for (let k = 0; k < 12; k++) { const z = clamp(s.p.z + (R() - .5) * 16, -16, 21), [l, r] = banks(z), x = mix(l, r, mix(.12, .75, R())); if (deep(x, z) > 1.3) { s.to.set(x, 0, z); break; } } s.due = t + mix(12, 26, R()); }
      a.subVectors(s.to, s.p); s.v.lerp(a.setLength(Math.min(.42, a.length())), 1 - Math.exp(-dt * .6)); s.p.addScaledVector(s.v, dt);
    }
    all.forEach((f, i) => {
      const o = f.ph + t * .07; a.set(f.s.p.x + Math.cos(o) * (1 + i % 3 * .7) - f.p.x, 0, f.s.p.z + Math.sin(o * 1.3) * (1 + i % 2 * .9) - f.p.z).multiplyScalar(.55).clampLength(.12, .95);
      for (const e of all) if (e !== f) { const dx = f.p.x - e.p.x, dz = f.p.z - e.p.z, d = Math.hypot(dx, dz); if (d < 1.7 && d > 1e-3) { a.x += dx / d * (1.7 - d) * 1.3; a.z += dz / d * (1.7 - d) * 1.3; } }
      if (deep(f.p.x, f.p.z) < .8) { const [l, r] = banks(f.p.z); a.x += Math.sign((l + r) / 2 - f.p.x) * .9; }
      f.v.lerp(a, 1 - Math.exp(-dt * 1.1)); f.p.addScaledVector(f.v, dt); const sp = f.v.length();
      let d = Math.atan2(f.v.x, f.v.z) - f.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const step = d * (1 - Math.exp(-dt * 2.2)); f.yaw += step;
      if (dt > 0) f.turn += (clamp(-step / dt * .22, -.3, .3) - f.turn) * (1 - Math.exp(-dt * 3)); f.beat += dt * (2.2 + sp * 7);
      aAt.setXYZW(i, f.p.x, f.p.z, f.yaw, f.size); aSwim.setXYZW(i, f.beat, f.turn, .5 + .5 * Math.sin(t * .11 + f.ph * 3), i);
    });
    aAt.needsUpdate = aSwim.needsUpdate = true;
  };
}

export function makePond() {
  const g = new THREE.Group(), a = swans(g), b = fish(g); let t = 0;
  g.userData.update = (dt, camera) => { const n = Math.max(1, Math.ceil(dt / .05)); for (let i = 0; i < n; i++) { t += dt / n; a(dt / n, t, camera); b(dt / n, t); } };
  g.userData.update(0); return g;
}
