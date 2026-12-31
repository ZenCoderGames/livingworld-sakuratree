import * as THREE from 'three';
import { mix, noise, smooth, clamp } from './util.js';
import { addWind } from './wind.js';

// Trunk, roots and the first stretch of each limb, melted into one smooth body.
// Works on a grid of distances to the wood, then wraps a surface round it.
const STEP = .05, MIN = [-2.35, -.55, -2.1], DIM = [96, 106, 88];
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };

// parts: [{ pts: [Vector3], r: [number], blend }]
export function meltWood(parts) {
  const [nx, ny, nz] = DIM, D = new Float32Array(nx * ny * nz).fill(9), T = new Float32Array(D.length), at = (i, j, k) => i + nx * (j + ny * k);
  for (const { pts, r, blend } of parts) {
    T.fill(9);
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1], R = Math.max(r[s], r[s + 1]) + .34, lo = [], hi = [];
      ['x', 'y', 'z'].forEach((c, q) => { lo[q] = Math.max(0, Math.floor((Math.min(a[c], b[c]) - R - MIN[q]) / STEP)); hi[q] = Math.min(DIM[q] - 1, Math.ceil((Math.max(a[c], b[c]) + R - MIN[q]) / STEP)); });
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L = dx * dx + dy * dy + dz * dz;
      for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
        const x = MIN[0] + i * STEP - a.x, y = MIN[1] + j * STEP - a.y, z = MIN[2] + k * STEP - a.z, t = clamp((x * dx + y * dy + z * dz) / L);
        const d = Math.hypot(x - dx * t, y - dy * t, z - dz * t) - mix(r[s], r[s + 1], t), q = at(i, j, k); if (d < T[q]) T[q] = d;
      }
    }
    for (let q = 0; q < D.length; q++) if (T[q] < 9) D[q] = smin(D[q], T[q], blend);
  }
  // Slow swells keep it from looking machined.
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = at(i, j, k); if (Math.abs(D[q]) < .25) { const x = i * STEP, y = j * STEP, z = k * STEP; D[q] += (noise(x * 3.1 + y * .8, z * 3.1 + y * .9 + 9) - .5) * .085; } }
  // Surface nets: one point in each cell the surface crosses.
  const pos = [], idx = [], id = new Int32Array(D.length).fill(-1), E = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]], g = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let m = 0; for (let c = 0; c < 8; c++) { g[c] = D[at(i + (c & 1), j + (c >> 1 & 1), k + (c >> 2))]; if (g[c] < 0) m |= 1 << c; }
    if (!m || m === 255) continue;
    let x = 0, y = 0, z = 0, n = 0;
    for (const [a, b] of E) if ((g[a] < 0) !== (g[b] < 0)) { const t = g[a] / (g[a] - g[b]); x += mix(a & 1, b & 1, t); y += mix(a >> 1 & 1, b >> 1 & 1, t); z += mix(a >> 2, b >> 2, t); n++; }
    id[at(i, j, k)] = pos.length / 3; pos.push(MIN[0] + (i + x / n) * STEP, MIN[1] + (j + y / n) * STEP, MIN[2] + (k + z / n) * STEP);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = D[at(i, j, k)] < 0;
    if (s !== D[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== D[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s);
    if (s !== D[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  // Where each point sits along and around its limb, for the bark.
  const grain = [];
  for (let v = 0; v < pos.length; v += 3) {
    let sx = 0, sy = 0, sz = 0, ss = 0, w = 0;
    parts.forEach(({ pts, r, start = 0 }) => {
      let best = 9, bx = 0, by = 0, bz = 0, bs = 0, len = start;
      for (let s = 0; s < pts.length - 1; s++) {
        const a = pts[s], b = pts[s + 1], dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L = Math.hypot(dx, dy, dz), x = pos[v] - a.x, y = pos[v + 1] - a.y, z = pos[v + 2] - a.z, t = clamp((x * dx + y * dy + z * dz) / (L * L));
        const ox = x - dx * t, oy = y - dy * t, oz = z - dz * t, d = Math.hypot(ox, oy, oz) - mix(r[s], r[s + 1], t); if (d < best) { best = d; bx = ox; by = oy; bz = oz; bs = len + t * L; } len += L;
      }
      const k = Math.exp(-Math.max(best, -.1) * 26); w += k; sx += bx * k; sy += by * k; sz += bz * k; ss += bs * k;
    });
    grain.push(sx / w, sy / w, sz / w, ss / w);
  }
  // Even out both, so neither facets nor the joins between limbs show in the bark.
  const even = (A, w, times) => {
    const n = A.length / w, sum = new Float32Array(A.length), cnt = new Uint16Array(n);
    while (times--) {
      sum.fill(0); cnt.fill(0);
      for (let t = 0; t < idx.length; t += 3) for (let e = 0; e < 3; e++) { const a = idx[t + e], b = idx[t + (e + 1) % 3]; for (let c = 0; c < w; c++) { sum[a * w + c] += A[b * w + c]; sum[b * w + c] += A[a * w + c]; } cnt[a]++; cnt[b]++; }
      for (let v = 0; v < n; v++) if (cnt[v]) for (let c = 0; c < w; c++) A[v * w + c] = mix(A[v * w + c], sum[v * w + c] / cnt[v], .6);
    }
  };
  even(pos, 3, 2); even(grain, 4, 14);
  return { pos, idx, grain };
}

// Bark is calculated for every pixel, so it stays sharp at any zoom.
export function barkMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: .9 });
  m.onBeforeCompile = s => {
    addWind(s, 'wood');
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aGrain; varying vec4 vGrain; varying vec3 vRest, vUpN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrain = aGrain; vRest = position; vUpN = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vGrain; varying vec3 vRest, vUpN; float bH, bMoss, bFade;
      float h3(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
      vec3 bump(vec3 n, vec3 p, float h){ vec3 dx = dFdx(p), dy = dFdy(p), a = cross(dy,n), b = cross(n,dx); float det = dot(dx,a); vec3 g = sign(det)*(dFdx(h)*a+dFdy(h)*b); return normalize(abs(det)*n-g); }`)
      .replace('#include <map_fragment>', `
        vec3 q = vGrain.xyz; float s = vGrain.w, big = smoothstep(.05,.26,length(q));
        vec3 warp = (vec3(n3(q*5.+s*1.6), n3(q*5.+7.+s*1.6), n3(q*5.+13.-s*1.6))-.5)*.05;
        vec3 along = vec3(.71,.52,-.47);
        float px = length(fwidth(q))+fwidth(s)*.3;
        // Long plates split by furrows, then finer fibres.
        float a = abs(n3((q+warp)*13.+along*s*1.7)*2.-1.), b = abs(n3((q+warp)*29.+along*s*4.3+5.)*2.-1.), c1 = n3(q*85.+along*s*17.);
        float f1 = 1.-smoothstep(.02,.06,px), f2 = 1.-smoothstep(.006,.022,px);
        float ridge = mix(.6, smoothstep(.03,.5,a), f1*mix(.35,1.,big))*mix(1., mix(.62,1.,smoothstep(.0,.45,b)), f1);
        // The pale crossways dashes that mark cherry bark.
        float dash = smoothstep(.60,.72,n3(q*vec3(7.)+vec3(0.,s*30.,s*3.)))*smoothstep(.45,.6,n3(q*4.+s*2.3+30.))*f1;
        bH = ridge*.030*big + dash*.007 + (c1-.5)*.007*f2;
        vec3 col = mix(vec3(.062,.034,.026), vec3(.270,.165,.120), ridge);
        col = mix(col, vec3(.36,.245,.19), smoothstep(.55,1.,ridge)*n3(q*6.+s)*.7);
        col = mix(col, vec3(.40,.29,.25), dash*.55*ridge); col *= mix(1., .78+.44*c1, f2);
        col = mix(vec3(.17,.105,.085), col, max(big,.25));
        float low = smoothstep(5.2,.6,vRest.y), pat = n3(vRest*4.2)*.6+n3(vRest*13.)*.4;
        bMoss = clamp(smoothstep(.35,.85,vUpN.y*.55+pat*.75)*low + smoothstep(.75,.05,vRest.y)*smoothstep(.3,.6,pat), 0., 1.);
        float tuft = n3(vRest*70.);
        col = mix(col, mix(vec3(.085,.135,.022), vec3(.27,.36,.065), tuft*.7+pat*.3), bMoss*.88); bH = mix(bH, .012+tuft*.012*f2, bMoss);
        diffuseColor.rgb = col*1.25;`)
      .replace('#include <normal_fragment_maps>', 'normal = bump(normal, -vViewPosition, bH);');
  };
  m.customProgramCacheKey = () => 'bark';
  return m;
}
