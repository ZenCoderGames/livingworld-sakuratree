import * as THREE from 'three';
import { rng, mix, clamp, smooth } from './util.js';
import { height, banks } from './ground.js';
import { treeSway, gust, WIND, SOLID, DISSOLVE, clearing } from './wind.js';

// ---- Settings: safe to change ----
export const BIRDS = {
  count: 90,          // all birds; add #birds-150 to the page address to try another number
  flocks: 3,
  size: .42,          // body length
  cruise: 5.2, minSpeed: 3.2, maxSpeed: 6.6, maxForce: 10,
  see: 3.2,           // how far a bird notices its neighbours
  space: 1.35,         // distance it tries to keep
  separation: 9, alignment: 1.5, cohesion: .8, follow: .9,
  group: [3, 6],      // birds that break off together
  every: [4, 10],     // seconds between break-offs
  stay: [9, 22],      // seconds on the branch
  home: .42,          // share of landings on the big tree; the rest go to trees round about
  roam: 44,           // how far out a flock may wander
};

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const FLOCK = 0, APPROACH = 1, LAND = 2, PERCH = 3, REJOIN = 4;
const CROWN = V(.4, 5.3, 0), CROWN_R = V(7.4, 4.1, 5.4); // birds in flight go round this
const MAIN = { c: CROWN, r: CROWN_R, main: true };
const inside = (p, h) => Math.hypot((p.x - h.c.x) / h.r.x, (p.y - h.c.y) / h.r.y, (p.z - h.c.z) / h.r.z); // under 1 is among the branches
const FOOT = .25; // body centre to feet, in body lengths

// ---- The flying and perching itself. No rendering here, so it can be tested alone. ----
export class Birds {
  constructor(perches, count = BIRDS.count, seed = 101) {
    this.R = rng(seed); this.t = 0; this.groups = []; this.next = 5; this.night = 0; this.storm = 0; this.eye = null; this.mixAt = 14;
    this.perches = perches.map(p => ({ home: MAIN, ...p, bird: null }));
    this.homes = [...new Set(this.perches.map(p => p.home))];
    this.flocks = Array.from({ length: BIRDS.flocks }, (_, i) => ({ i, phase: i * 2.1 + .6, goal: V(), centre: V(), n: 0, lead: V(4 + 11 * Math.cos(i * 2.1 + .6), 7, -3 + 9 * Math.sin(i * 2.1 + .6)), v: V(-Math.sin(i * 2.1 + .6), 0, Math.cos(i * 2.1 + .6)).multiplyScalar(4.8), way: [], due: 0 }));
    this.flocks.forEach(f => this.guide(f));
    const r = () => this.R() - .5;
    this.birds = Array.from({ length: count }, (_, i) => {
      const flock = this.flocks[i % BIRDS.flocks];
      return { id: i, flock, state: FLOCK, group: null, perch: null, p: flock.goal.clone().add(V(r() * 5, r() * 2.4, r() * 5)), v: V(r(), 0, r()).setLength(BIRDS.cruise), a: V(),
        yaw: 0, pitch: 0, roll: 0, fold: 0, flap: 0, beat: this.R() * 6, rate: mix(.88, 1.15, this.R()), effort: 1, wait: 0, scale: mix(.9, 1.12, this.R()) };
    });
    this.breakOff(true, MAIN); // someone is already home when the scene opens
    const by = this.homes.find(h => h.root && Math.hypot(h.root[0] - 18.5, h.root[1] + 11) < 1); if (by) this.breakOff(true, by);
  }
  range([a, b]) { return mix(a, b, this.R()); }

  // Each flock follows an unseen leader, which flies one short trip after another: round a tree, along the river, or out
  // over the hills and back. Trips are drawn at random, so no route repeats. At most one flock is far off at a time.
  plan(f) {
    const roll = this.R(), away = this.flocks.some(o => o !== f && Math.hypot(o.lead.x - 2, o.lead.z) > 24), way = f.way = [];
    if (roll < .40) {
      const near = this.homes.filter(h => !h.main && h.c.distanceTo(f.lead) < 30 && (!away || Math.hypot(h.c.x, h.c.z) < 24)), h = near.length && this.R() < .55 ? near[this.R() * near.length | 0] : MAIN;
      const from = Math.atan2(f.lead.z - h.c.z, f.lead.x - h.c.x), dir = this.R() < .5 ? -1 : 1, turns = this.range([.4, 1.3]), wide = this.range([3.5, 7.5]), top = this.range([-1.5, 3.5]), sway = this.range([0, 2.2]), n = Math.ceil(turns * 6), skew = this.range([.75, 1.3]);
      for (let i = 1; i <= n; i++) { const a = from + dir * i * 1.047; way.push(V(h.c.x + Math.cos(a) * (h.r.x + wide) * skew, h.c.y + top + sway * Math.sin(i * 1.3 + f.i), h.c.z + Math.sin(a) * (h.r.z + wide))); }
    } else if (roll < .64) { // low along the river, either way
      const up = f.lead.z > 0, side = this.range([.3, .7]), a = this.range([18, 30]), b = this.range([-26, -10]), low = this.range([1.2, 2.2]);
      for (let i = 0; i <= 6; i++) { const z = up ? mix(a, b, i / 6) : mix(b, a, i / 6), [l, r] = banks(z); way.push(V(mix(l, r, side), i === 0 || i === 6 ? 6 : low, z)); }
    } else {
      const n = 1 + (this.R() * 3 | 0); let a = Math.atan2(f.lead.z, f.lead.x - 2);
      for (let i = 0; i < n; i++) { a += this.range([-1.5, 1.5]); const d = away ? this.range([10, 22]) : this.range([18, BIRDS.roam]), x = 2 + Math.cos(a) * d, z = Math.sin(a) * d; way.push(V(x, Math.max(0, height(x, z)) + this.range([5, 12.5]), z)); }
    }
  }
  guide(f, dt = 0) {
    f.phase += dt * .42; const a = f.phase;
    if (this.night > .6 || (this.storm > .5 && f.i > 0)) { f.goal.set(30 + 7 * Math.cos(a), 13 + 2 * Math.sin(a * .7), -92 + 7 * Math.sin(a)); return; } // off over the hills to roost; one flock braves a storm
    if (!f.way.length) { this.plan(f); f.due = this.t + 14; }
    const to = G1.subVectors(f.way[0], f.lead), d = to.length();
    if (d < 3.4 || this.t > f.due) { f.way.shift(); f.due = this.t + 14; }
    to.multiplyScalar(4.9 / (d + .01)).sub(f.v).multiplyScalar(1.5);
    for (const h of this.homes) { const k = inside(f.lead, h); if (k < 1.7) to.addScaledVector(G2.subVectors(f.lead, h.c).divide(h.r).normalize(), (1.7 - k) * 13); }
    f.v.addScaledVector(to.clampLength(0, 6.5), dt).setLength(clamp(f.v.length(), 3.8, 5)); f.lead.addScaledVector(f.v, dt); f.lead.y = Math.max(f.lead.y, 1.2);
    f.goal.copy(f.lead); f.goal.y += .7 * Math.sin(a * 2.3 + f.i);
  }
  // A tree that has faded out of the viewer's way (see 'clearing' in wind.js) is no place to sit.
  hidden(h) {
    if (h.main || !this.eye) return false; const e = this.eye, rx = .9 - e.x, rz = -e.z, bx = h.root[0] - e.x, bz = h.root[1] - e.z, k = clamp((bx * rx + bz * rz) / (rx * rx + rz * rz), 0, .75);
    return Math.hypot(bx - rx * k, bz - rz * k) < 6.6 || Math.hypot(bx, bz) < 9.2;
  }

  // ---- Group controller: chooses who leaves, where they land and when they go back ----
  pickHome(flock) {
    if (this.R() < BIRDS.home) return MAIN;
    const at = flock.n ? flock.centre : flock.lead, near = this.homes.filter(h => !h.main && !this.hidden(h) && !this.groups.some(g => g.home === h)).sort((a, b) => a.c.distanceToSquared(at) - b.c.distanceToSquared(at)).slice(0, 7);
    return near[this.R() * near.length | 0] || MAIN;
  }
  breakOff(instant = false, home = null) {
    const flock = this.flocks[this.R() * this.flocks.length | 0]; home ||= this.pickHome(flock);
    const free = this.perches.filter(p => !p.bird && p.home === home); if (home.main ? free.length < 8 : !free.length) return;
    const pool = this.birds.filter(b => b.flock === flock && b.state === FLOCK);
    const n = Math.min(Math.round(this.range([BIRDS.group[0] - .49, BIRDS.group[1] + .49])), Math.floor(pool.length / 2), home.main ? 99 : free.length); if (n < 1) return;
    const spot = free[this.R() * free.length | 0], lead = pool[this.R() * pool.length | 0];
    const near = (list, get, to) => list.sort((a, b) => get(a).distanceToSquared(to) - get(b).distanceToSquared(to));
    const birds = near(pool, b => b.p, lead.p).slice(0, n), spots = [];
    for (const s of near(free, s => s.p, spot.p)) { if (spots.every(q => q.p.distanceTo(s.p) > .42)) spots.push(s); if (spots.length === n) break; }
    // Gather just outside the crown, on the open side of the branch, before going in.
    const out = V().subVectors(spot.p, home.c);
    if (home.main) { out.z = Math.abs(out.z) + 2.5; out.y = Math.max(out.y * .5, -1.2); } else { out.x += (this.R() - .5) * 2; out.z += (this.R() - .5) * 2; out.y = Math.max(out.y, .6 * home.r.y); }
    const gate = out.multiplyScalar(1.22 / Math.hypot(out.x / home.r.x, out.y / home.r.y, out.z / home.r.z)).add(home.c);
    const g = { birds, flock, gate, home, state: APPROACH, until: 0, born: this.t };
    birds.forEach((b, i) => {
      b.group = g; b.perch = spots[i % spots.length]; b.perch.bird = b; b.state = APPROACH;
      if (instant) { b.state = PERCH; b.p.copy(b.perch.p); b.v.set(0, 0, 0); b.fold = 1; b.yaw = this.R() * 6; b.wait = this.t + this.R() * 4; }
    });
    if (instant) { g.state = PERCH; g.until = 11; }
    this.groups.push(g);
  }
  direct(dt) {
    this.next -= dt;
    const limit = Math.max(2, Math.round(this.birds.length / 20));
    if (this.next < 0 && this.night < .35) { if (this.groups.length < limit) this.breakOff(); this.next = this.range(BIRDS.every); }
    // Now and then part of the biggest flock goes over to the smallest.
    if (this.t > this.mixAt) {
      this.mixAt = this.t + this.range([12, 28]); const by = [...this.flocks].sort((a, b) => b.n - a.n), from = by[0], to = by[by.length - 1], pool = this.birds.filter(b => b.flock === from && b.state === FLOCK);
      if (from !== to && pool.length > 12) { const c = pool[this.R() * pool.length | 0].p.clone(); pool.sort((a, b) => a.p.distanceToSquared(c) - b.p.distanceToSquared(c)).slice(0, Math.round(this.range([4, 10]))).forEach(b => { b.flock = to; }); }
    }
    for (const g of this.groups) {
      if (g.state === PERCH && this.hidden(g.home)) g.until = this.t;
      if (g.state === APPROACH && g.birds.every(b => b.state === PERCH)) { g.state = PERCH; g.until = this.t + this.range(BIRDS.stay); }
      if (g.state === PERCH && this.t > g.until && this.night < .4) { // one goes, the rest follow in quick succession
        g.state = REJOIN; g.birds.forEach((b, i) => { b.leave = this.t + i * mix(.12, .4, this.R()); });
      }
      if (g.state === REJOIN) for (const b of g.birds) if (b.state === PERCH && this.t >= b.leave) {
        b.state = REJOIN; b.perch.bird = null;
        b.v.subVectors(g.gate, b.p).setY(0).normalize().multiplyScalar(2.6).setY(2.7); b.perch = null;
      }
    }
    this.groups = this.groups.filter(g => g.birds.some(b => b.group === g));
  }

  // ---- Steering ----
  // Turn a wanted direction into a steering push.
  steer(b, dir, speed, weight) {
    const l = dir.length(); if (l < 1e-5) return;
    b.a.x += (dir.x / l * speed - b.v.x) * weight; b.a.y += (dir.y / l * speed - b.v.y) * weight; b.a.z += (dir.z / l * speed - b.v.z) * weight;
  }
  flockWith(b, same) {
    const sep = S1.set(0, 0, 0), ali = S2.set(0, 0, 0), coh = S3.set(0, 0, 0); let n = 0;
    for (const o of this.birds) {
      if (o === b || o.state === PERCH || o.state === LAND) continue;
      const dx = b.p.x - o.p.x, dy = b.p.y - o.p.y, dz = b.p.z - o.p.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > BIRDS.see * BIRDS.see) continue;
      const d = Math.sqrt(d2) + 1e-4;
      if (d < BIRDS.space) { const k = (1 - d / BIRDS.space) / d; sep.x += dx * k; sep.y += dy * k; sep.z += dz * k; }
      if (same(o)) { ali.add(o.v); coh.add(o.p); n++; }
    }
    b.a.addScaledVector(sep, BIRDS.separation * 1.6);
    if (n) { this.steer(b, ali, BIRDS.cruise, BIRDS.alignment); this.steer(b, coh.divideScalar(n).sub(b.p), BIRDS.cruise, BIRDS.cohesion * .5); }
  }
  avoid(b, eye) {
    // Slide round a crown instead of bouncing off it.
    for (const h of this.homes) {
      if (Math.abs(b.p.x - h.c.x) > h.r.x * 1.3 || Math.abs(b.p.z - h.c.z) > h.r.z * 1.3) continue; const k = inside(b.p, h);
      if (k < 1.3) {
        const n = S2.subVectors(b.p, h.c).divide(h.r).divide(h.r).normalize(), push = (1.3 - k) / .3;
        b.a.addScaledVector(n, push * 11);
        const inward = b.v.dot(n); if (inward < 0) b.a.addScaledVector(n, -inward * 3 * Math.min(push, 1));
      }
    }
    const floor = Math.max(0, height(b.p.x, b.p.z)) + .9; // stay above water and grass
    if (b.p.y < floor + .8) b.a.y += (floor + .8 - b.p.y) * 14 - Math.min(0, b.v.y) * 3;
    if (b.p.y > 17 && b.p.z > -50) b.a.y -= (b.p.y - 17) * 5;
    if (eye) { const e = S3.subVectors(b.p, eye), d = e.length(); if (d < 3.5) b.a.addScaledVector(e, (3.5 - d) * 9 / (d + .01)); }
  }

  update(dt, eye) {
    this.t += dt; const t = this.t; this.eye = eye || null;
    for (const f of this.flocks) { this.guide(f, dt); f.centre.set(0, 0, 0); f.n = 0; }
    for (const b of this.birds) if (b.state === FLOCK) { b.flock.centre.add(b.p); b.flock.n++; }
    for (const f of this.flocks) if (f.n) f.centre.divideScalar(f.n); else f.centre.copy(f.goal);
    this.direct(dt);
    for (const b of this.birds) {
      b.a.set(0, 0, 0);
      if (b.state === PERCH) { this.rest(b, dt, t); continue; }
      if (b.state === LAND) { this.land(b, dt, t); continue; }
      let top = BIRDS.maxSpeed;
      if (b.state === FLOCK) {
        this.flockWith(b, o => o.state === FLOCK && o.flock === b.flock);
        const away = clamp((b.p.distanceTo(b.flock.goal) - 14) / 25); top += away * 9; // long trips are flown fast
        this.steer(b, S1.subVectors(b.flock.goal, b.p), BIRDS.cruise * 1.1 + away * 9, BIRDS.follow + away);
        this.avoid(b, eye);
      } else if (b.state === APPROACH) {
        const g = b.group, d = b.p.distanceTo(g.gate);
        this.flockWith(b, o => o.group === g);
        this.steer(b, S1.subVectors(g.gate, b.p), mix(3.4, BIRDS.cruise * 1.1, clamp(d / 6)), 3.2);
        this.avoid(b, eye);
        if (d < 1.7) this.startLanding(b, t);
      } else {
        const far = b.p.distanceTo(b.flock.centre); top = 8.4;
        this.flockWith(b, o => o.group === b.group || o.flock === b.flock);
        const clear = inside(b.p, b.group.home) > 1.15;
        if (!clear) b.a.addScaledVector(S1.subVectors(b.group.gate, b.p).normalize(), 9);
        else { this.steer(b, S1.subVectors(b.flock.centre, b.p), top, 2.4); this.avoid(b, eye); }
        if (far < 3.2 || (clear && far > 25)) { b.state = FLOCK; b.group = null; }
      }
      if (WIND.gale.value > .01) { const w = WIND.gale.value * 2.6 * gust(b.p.x + b.id, b.p.z, WIND.t.value * 1.6); b.a.x -= w; b.a.z += w * .35; b.a.y += WIND.gale.value * 2.2 * Math.sin(t * 2.1 + b.id * 1.9); }
      b.a.clampLength(0, BIRDS.maxForce * (b.state === REJOIN ? 1.5 : 1));
      b.v.addScaledVector(b.a, dt);
      const s = b.v.length(), low = b.state === REJOIN ? 2.4 : BIRDS.minSpeed;
      b.v.y = clamp(b.v.y, -s * .6, s * .72);
      b.v.setLength(clamp(b.v.length(), low, top)); b.p.addScaledVector(b.v, dt);
      this.pose(b, dt, clamp(.55 + b.v.y * .22 + b.a.length() * .035, .25, 1.3));
      b.fold = Math.max(0, b.fold - dt * 5);
    }
  }
  seat(b, t, out) {
    const p = b.perch.p, w = WIND.t.value;
    if (b.perch.home.main) treeSway(p.x, p.y, p.z, w, out); else { const s = gust(p.x, p.z, w) * .09 + .035 * Math.sin(w * 1.5 + p.x * 1.3 + p.y * 1.1); out.set(-s, 0, s * .35); } // same as 'leaf' in wind.js
    out.add(p); out.y += FOOT * BIRDS.size * b.scale; return out; }

  // The last stretch is a planned curve, so feet always meet the branch.
  startLanding(b, t) {
    b.state = LAND; b.from = b.p.clone(); b.v0 = b.v.clone(); b.t0 = t;
    b.time = clamp(b.p.distanceTo(b.perch.p) * 2.1 / b.v.length(), .8, 4.6);
  }
  land(b, dt, t) {
    const s = clamp((t - b.t0) / b.time), s2 = s * s, s3 = s2 * s, end = this.seat(b, t, S1), old = S2.copy(b.p), T = b.time;
    // Comes in slightly from above, slowing to a stop.
    const m1 = S3.subVectors(end, b.from).setY(0).normalize().multiplyScalar(.9).setY(-.9);
    b.p.copy(b.from).multiplyScalar(2 * s3 - 3 * s2 + 1).addScaledVector(b.v0, (s3 - 2 * s2 + s) * T).addScaledVector(end, 3 * s2 - 2 * s3).addScaledVector(m1, (s3 - s2) * T);
    if (dt > 0) b.v.subVectors(b.p, old).divideScalar(dt);
    const brake = smooth(.55, .95, s);
    this.pose(b, dt, mix(.5, 1.35, brake), brake);
    if (s >= 1) { b.state = PERCH; b.v.set(0, 0, 0); b.wait = t + this.range([.8, 3]); b.want = b.yaw; }
  }
  rest(b, dt, t) {
    this.seat(b, t, b.p);
    if (t > b.wait) { b.want = b.yaw + (this.R() - .5) * 2.6; b.wait = t + this.range([1.2, 5]); b.hop = t; }
    b.yaw += ((b.want ?? b.yaw) - b.yaw) * (1 - Math.exp(-dt * 11));
    const h = t - (b.hop ?? -9); if (h < .22) b.p.y += Math.sin(h / .22 * Math.PI) * .035;
    b.pitch += (.62 + .05 * Math.sin(t * 1.7 + b.id) - b.pitch) * (1 - Math.exp(-dt * 7));
    b.roll *= Math.exp(-dt * 8); b.fold = Math.min(1, b.fold + dt * 4.5); b.flap *= Math.exp(-dt * 8);
  }
  pose(b, dt, effort, brake = 0) {
    const flat = Math.hypot(b.v.x, b.v.z);
    if (flat > .25) { let d = Math.atan2(b.v.x, b.v.z) - b.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const step = d * (1 - Math.exp(-dt * 9)); b.yaw += step;
      const bank = dt > 0 ? clamp(-step / dt * .34, -1.05, 1.05) : 0; b.roll += (bank * (1 - brake) - b.roll) * (1 - Math.exp(-dt * 5)); }
    const climb = Math.atan2(b.v.y, Math.max(flat, .6)) * .8;
    b.pitch += (mix(climb, .85, brake) - b.pitch) * (1 - Math.exp(-dt * 7));
    // Bursts of beats, then short glides.
    const glide = smooth(.15, .6, Math.sin(this.t * .9 * b.rate + b.id * 1.7)) * smooth(.95, .6, effort) * (1 - brake);
    b.effort += ((1 - glide) * clamp(effort, .5, 1.2) - b.effort) * (1 - Math.exp(-dt * 6));
    b.beat += dt * b.rate * mix(17, 27, clamp(effort - .4));
    b.flap = Math.sin(b.beat) * .85 * b.effort + .16;
  }
}
const S1 = V(), S2 = V(), S3 = V(), G1 = V(), G2 = V();

// ---- The bird model: +z is forward, body is one unit long ----
function model() {
  const pos = [], fold = [], part = [], col = [], idx = [];
  const back = new THREE.Color('#2f3f66'), belly = new THREE.Color('#fff1e2'), throat = new THREE.Color('#c9683f'), tip = new THREE.Color('#1f2947'), beak = new THREE.Color('#33292b'), c = new THREE.Color();
  // part: 0 body, +-(1..2) wing (1 + distance along the span), 9 legs
  const vert = (x, y, z, k, w = 0, f = null) => { pos.push(x, y, z); fold.push(...(f || [x, y, z])); part.push(w); col.push(k.r, k.g, k.b); return pos.length / 3 - 1; };
  // Body rings: z, radius, height of centre, how flat
  const rings = [[.56, .004, .045], [.47, .026, .045], [.43, .068, .05], [.35, .105, .055], [.25, .108, .04], [.12, .135, .01], [-.03, .14, -.005], [-.2, .105, .005], [-.36, .05, .02], [-.46, .02, .025]], N = 10;
  rings.forEach(([z, r, y], i) => { for (let j = 0; j < N; j++) {
    const a = j / N * Math.PI * 2, u = Math.sin(a);
    c.copy(belly).lerp(back, smooth(-.25, .2, u)); if (i > 1 && i < 5 && u < .1) c.copy(throat); if (i < 2) c.copy(beak);
    const v = vert(Math.cos(a) * r * .92, y + u * r, z, c);
    if (i < rings.length - 1) { const n = j === N - 1 ? 1 - N : 1; idx.push(v, v + n, v + N, v + N, v + n, v + n + N); }
  } });
  for (const s of [-1, 1]) {
    // Forked tail
    const a = vert(0, .03, -.3, back), b = vert(s * .055, .03, -.32, back), d = vert(s * .15, .02, -.86, tip), e = vert(s * .02, .025, -.58, back); idx.push(a, b, e, b, d, e);
    // Wing: long, swept back, with a folded pose lying along the flank
    const K = 7, C = 3; let first = pos.length / 3;
    for (let i = 0; i < K; i++) for (let j = 0; j < C; j++) {
      const u = i / (K - 1), q = j / (C - 1), lead = .2 + .13 * Math.sin(u * 2.4) - .52 * Math.pow(u, 2.1), chord = mix(.30, .025, Math.pow(u, 1.15));
      c.copy(back).lerp(tip, clamp(q * .55 + u * .45));
      vert(s * u * .98, .055 + .02 * Math.sin(q * 3.1), lead - q * chord, c, s * (1 + u),
        [s * (mix(.118, .03, u) + .012 * (1 - q)), mix(.07, .055, u) - q * mix(.09, .01, u) + .035, .18 - u * .82 - q * .1]);
      if (i < K - 1 && j < C - 1) { const v = first + i * C + j; idx.push(v, v + 1, v + C, v + C, v + 1, v + C + 1); }
    }
    // Leg
    const l = [vert(s * .05 - .008, -.08, .02, beak, 9), vert(s * .05 + .008, -.08, .02, beak, 9), vert(s * .05 - .008, -.235, -.14, beak, 9), vert(s * .05 + .008, -.235, -.14, beak, 9)];
    idx.push(l[0], l[1], l[2], l[2], l[1], l[3]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aFold', new THREE.Float32BufferAttribute(fold, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export function makeBirds(perches) {
  const asked = /^#birds-(\d+)$/.exec(globalThis.location?.hash || ''), count = asked ? clamp(+asked[1], 1, 400) : BIRDS.count;
  const flight = new Birds(perches, count), geo = model(), aPose = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3); // wing beat, folding, how solid
  aPose.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aPose', aPose);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, alphaToCoverage: true });
  mat.onBeforeCompile = s => {
    s.uniforms.uVeil = SOLID.uVeil;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aFold; attribute float aPart; attribute vec3 aPose; varying float vOpen;')
      .replace('#include <begin_vertex>', `vec3 transformed = position; vOpen = aPose.z;
      if (abs(aPart) > 8.) transformed = mix(vec3(position.x,-.06,0.), position, aPose.y); // legs tuck away in flight
      else if (abs(aPart) > .5) {
        float s = sign(aPart), u = abs(aPart)-1., bend = aPose.x*(.8+.45*u) - .12*u;
        vec3 f = vec3(s*(.06+u*.92*cos(bend)), position.y+u*.92*sin(bend), position.z);
        transformed = mix(f, aFold, aPose.y);
      }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uAmb; varying float vOpen;' + SOLID.glsl).replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n' + DISSOLVE).replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, diffuseColor.rgb*uAmb, .3);\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'bird'; mat.userData.snow = 0;
  const mesh = new THREE.InstancedMesh(geo, mat, count); mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const o = new THREE.Object3D(); o.rotation.order = 'YXZ';
  mesh.userData.flight = flight;
  // A tree that would block the view fades out, and so do the birds on it, or within a few wing beats of landing or leaving.
  const solid = (b, eye) => {
    if (b.perch) b.tree = b.perch; if (!eye || !b.tree?.home.root) return 1;
    return mix(clearing(b.tree.home.root, eye), 1, smooth(1, 4, b.p.distanceTo(b.tree.p)));
  };
  mesh.userData.update = (dt, eye) => {
    // Long frames are split so that steering stays steady.
    const n = Math.max(1, Math.ceil(dt / .034)); for (let i = 0; i < n; i++) flight.update(dt / n, eye);
    flight.birds.forEach((b, i) => {
      o.position.copy(b.p); o.rotation.set(-b.pitch, b.yaw, b.roll); o.scale.setScalar(BIRDS.size * b.scale); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix);
      aPose.setXYZ(i, b.flap, smooth(0, 1, b.fold), solid(b, eye));
    });
    mesh.instanceMatrix.needsUpdate = true; aPose.needsUpdate = true;
  };
  mesh.userData.update(0);
  return mesh;
}
