import * as THREE from 'three';
import { rng, clamp, mix, smooth } from './util.js';
import { height, shoreDist } from './ground.js';
import { TIME, EYE, WIND } from './wind.js';
import { SKY } from './daylight.js';

const COUNT = { rain: 24000, snow: 11000, splash: 6000, petals: 3200 };
const DOME = 400; // radius of the sky dome
const LEAD = 2.8; // seconds of rumbling before the bolt
const approach = (v, to, step) => v < to ? Math.min(to, v + step) : Math.max(to, v - step);

export class Weather {
  constructor(scene, calm = false) {
    this.kind = 'clear'; this.rain = this.snow = this.storm = this.gale = 0; this.calm = calm; this.R = rng(Date.now() % 1e6); this.next = 4; this.age = 99; this.at = new THREE.Vector3(); this.top = new THREE.Vector3(0, 20, 0); this.power = 0; this.gust = new THREE.Vector3();
    this.lit = { value: 0 }; this.dense = { value: 0 }; this.vel = { value: new THREE.Vector3(0, -1, 0) }; this.move = { value: new THREE.Vector3() }; this.blow = { value: new THREE.Vector3() }; // speed of the rain, and how far rain and blown petals have travelled
    this.mid = { value: new THREE.Vector3() }; this.px = { value: 900 };
    const uniforms = { uTime: TIME, uEye: EYE, uMid: this.mid, uAmb: SKY.uAmb, uRain: SKY.uRain, uFall: SKY.uFall, uPx: this.px, uVel: this.vel, uMove: this.move, uBlow: this.blow, uDense: this.dense, uWindT: WIND.t, uGale: WIND.gale, uBolt: SKY.uBolt };
    const base = n => { const R = rng(n), a = new Float32Array(n * 4); for (let i = 0; i < a.length; i++) a[i] = R(); return a; };
    // Drops live in a box that travels with the viewer and wraps round, so rain is always everywhere in view.
    const wrap = `uniform float uTime; uniform vec3 uEye, uMid; varying float vA;
      vec3 place(vec3 b, vec3 move, vec3 box){ return mod(b*box+move-uMid+box*.5, box)-box*.5+uMid; }`;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3)); g.setIndex([0, 1, 2, 2, 1, 3]);
    g.setAttribute('aBase', new THREE.InstancedBufferAttribute(base(COUNT.rain), 4)); g.instanceCount = COUNT.rain;
    // Nothing falls close to the lens. Rain fills the scene from in front of the tree to far behind it, thinning and
    // paling with distance, and a drop too thin for a whole pixel gets fainter rather than wider.
    this.drops = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 aBase; uniform float uDense, uPx; uniform vec3 uVel, uMove; uniform vec4 uBolt; varying float vL; ${wrap}
        void main(){ vec3 d = normalize(uVel), p = place(aBase.xyz, uMove*(.85+.3*aBase.w), vec3(76.,20.,76.));
          float far = distance(p,uEye), thin = .0075, px = far/uPx; vec3 side = normalize(cross(d,p-uEye));
          vec2 lb = p.xz-uBolt.xz; vL = uBolt.w*exp(-dot(lb,lb)/75.);
          p += d*position.y*(.28+.34*aBase.w)+side*position.x*max(thin,px*.55);
          vA = smoothstep(8.,17.,far)*smoothstep(54.,30.,far)*min(1.,thin/(px*.55)+.25)*step(fract(aBase.w*17.),uDense)*(.25+.75*position.y);
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: `uniform vec3 uAmb; varying float vA, vL; void main(){ if (vA < .01) discard; gl_FragColor = vec4(vec3(.80,.86,.95)*(uAmb*.85+.05+vL*vec3(.75,.85,1.1)), vA*(.24+.30*vL)); }` }));
    // Where drops land: a tiny crown of spray that opens and is gone, on land and lake alike.
    const R = rng(77), spots = new Float32Array(COUNT.splash * 3);
    for (let i = 0; i < COUNT.splash; i++) { const r = 26 * Math.sqrt(R()), a = R() * 6.283, x = Math.cos(a) * r, z = Math.sin(a) * r; spots.set([x, Math.max(0, height(x, z)) + .05, z], i * 3); }
    const c = new THREE.BufferGeometry(); c.setAttribute('position', new THREE.BufferAttribute(spots, 3)); c.setAttribute('aBase', new THREE.BufferAttribute(base(COUNT.splash), 4));
    this.splashes = new THREE.Points(c, new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false,
      vertexShader: `attribute vec4 aBase; uniform float uRain, uPx, uTime; uniform vec3 uEye; varying float vA, vK;
        void main(){ float t = uTime*(.8+.5*aBase.y)+aBase.x, n = floor(t); vK = fract(t)*5.; vec3 p = position; p.xz += (fract(sin(n*vec2(12.99,78.23)+aBase.zw*40.)*43758.5)-.5)*.5;
          float far = distance(p,uEye); vA = step(vK,1.)*(1.-vK)*smoothstep(5.,10.,far)*smoothstep(46.,20.,far)*step(aBase.w,uRain*1.02);
          vec4 e = viewMatrix*vec4(p,1.); gl_Position = vA > .01 ? projectionMatrix*e : vec4(2.,2.,2.,1.); gl_PointSize = clamp(uPx*(.10+.12*aBase.z)/-e.z, 2., 16.); }`,
      fragmentShader: `uniform vec3 uAmb; varying float vA, vK; void main(){ vec2 q = gl_PointCoord*2.-1.; q.y = -q.y; // a low fan of spray above the landing point
          float r = length(q*vec2(1.,1.25)+vec2(0.,.25)), ring = smoothstep(.22,.0,abs(r-(.15+.65*vK)))*smoothstep(-.35,.05,q.y); if (ring*vA < .01) discard;
          gl_FragColor = vec4(vec3(.84,.90,.98)*(uAmb*.9+.05), ring*vA*.5); }` }));
    const s = new THREE.BufferGeometry(); s.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(COUNT.snow * 3), 3)); s.setAttribute('aBase', new THREE.BufferAttribute(base(COUNT.snow), 4));
    this.flakes = new THREE.Points(s, new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false,
      vertexShader: `attribute vec4 aBase; uniform float uFall, uPx; ${wrap}
        void main(){ float k = aBase.w*40.; vec3 move = vec3(-.55,-1.05*(.7+.6*aBase.w),.2)*uTime + vec3(sin(uTime*.7+k)*.45, 0., cos(uTime*.55+k*1.7)*.45);
          vec3 p = place(aBase.xyz, move, vec3(56.,18.,56.)); float far = distance(p,uEye);
          vA = smoothstep(3.,9.,far)*smoothstep(42.,26.,far)*step(aBase.w,uFall*1.02);
          vec4 e = viewMatrix*vec4(p,1.); gl_Position = projectionMatrix*e; gl_PointSize = clamp(uPx*(.035+.05*fract(k))/-e.z, 1.5, 26.); }`,
      fragmentShader: `uniform vec3 uAmb; varying float vA; void main(){ float d = length(gl_PointCoord-.5)*2.; float a = smoothstep(1.,.25,d)*vA; if (a < .01) discard; gl_FragColor = vec4(vec3(1.,1.02,1.06)*(uAmb*.98+.04), a*.9); }` }));
    // Petals torn loose by the wind, tumbling across the whole scene.
    const l = new THREE.BufferGeometry(); l.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(COUNT.petals * 3), 3)); l.setAttribute('aBase', new THREE.BufferAttribute(base(COUNT.petals), 4));
    this.petals = new THREE.Points(l, new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false,
      vertexShader: `attribute vec4 aBase; uniform float uGale, uPx, uWindT, uRain; uniform vec3 uBlow; varying vec3 vSpin; ${wrap}
        void main(){ float k = aBase.w*40.; vec3 move = uBlow*(.75+.6*aBase.w)+vec3(0., sin(uWindT*1.1+k)*.7, cos(uWindT*.8+k*1.7)*.6);
          vec3 p = place(aBase.xyz, move, vec3(60.,13.,60.)); float far = distance(p,uEye); vA = smoothstep(7.,15.,far)*smoothstep(48.,32.,far)*step(aBase.w*1.5,uGale*(1.02-.55*uRain));
          vSpin = vec3(uWindT*(1.6+2.*fract(k))+k, .25+.75*abs(sin(uWindT*(1.9+fract(k*3.))+k*2.)), fract(k*7.)); vec4 e = viewMatrix*vec4(p,1.); gl_Position = projectionMatrix*e; gl_PointSize = clamp(uPx*(.115+.075*fract(k))/-e.z, 2., 15.); }`,
      fragmentShader: `uniform vec3 uAmb; varying float vA; varying vec3 vSpin; void main(){ vec2 q = gl_PointCoord*2.-1.; float c = cos(vSpin.x), s = sin(vSpin.x); q = mat2(c,s,-s,c)*q; q.y /= vSpin.y*.62;
        float a = smoothstep(1.,.75,length(q))*vA; if (a < .02) discard; gl_FragColor = vec4(mix(vec3(.96,.60,.70),vec3(1.,.86,.89),vSpin.z)*(.8+.2*vSpin.y)*uAmb, a); }` }));
    this.makeBolt(scene);
    for (const m of [this.drops, this.splashes, this.flakes, this.petals]) { m.frustumCulled = false; m.renderOrder = 5; m.layers.set(1); scene.add(m); }
    this.update(0, new THREE.Vector3());
  }
  // ---- Lightning ----
  // A strike runs like a real one: thunder builds, a faint feeler creeps down from the cloud, then the main stroke lights up,
  // flutters once and breaks into beads as it cools. Its light falls off with distance: it reaches the tree, ground, lake, rain and
  // cloud around it, and never the whole picture.
  makeBolt(scene) {
    const N = 9000, g = new THREE.BufferGeometry(); this.boltPos = new THREE.BufferAttribute(new Float32Array(N * 3), 3); this.boltInfo = new THREE.BufferAttribute(new Float32Array(N * 4), 4); // edge, how far along, heat, 1 = halo
    g.setAttribute('position', this.boltPos); g.setAttribute('aInfo', this.boltInfo); this.boltAge = { value: 9 };
    const add = { uniforms: { uFlash: this.lit, uAge: this.boltAge, uPx: this.px }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending };
    this.bolt = new THREE.Mesh(g, new THREE.ShaderMaterial({ ...add, vertexShader: 'attribute vec4 aInfo; varying vec4 vI; varying vec3 vP; void main(){ vI = aInfo; vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform float uAge; varying vec4 vI; varying vec3 vP; float h(float n){ return fract(sin(n)*43758.5453); } float n1(float x){ float i = floor(x), f = fract(x); f = f*f*(3.-2.*f); return mix(h(i),h(i+1.),f); }
        void main(){ float x = vI.x*vI.x, heat = vI.z, glow;
          if (uAge < 0.) { float tip = (uAge+.34)/.34*1.05; glow = step(vI.y,tip)*(.10+.55*exp(-(tip-vI.y)*26.)); }                         // the feeler, brightest at its tip
          else { float main = min(1.,uAge/.045)*(exp(-uAge/.15)*.75+exp(-uAge/.42)*.40)+.22*exp(-pow((uAge-.25)/.055,2.)); glow = pow(main, mix(2.4,1.,smoothstep(.15,1.,heat)))*mix(.45,1.,heat);
            float bead = n1(vI.y*70.+h(heat)*9.); glow *= mix(1., smoothstep(.25,.8,bead)*1.5, smoothstep(.18,.6,uAge)); }
          glow *= .78+.44*n1(vI.y*140.+7.);
          vec3 c; if (vI.w > .5) c = vec3(.34,.40,1.)*(exp(-x*5.5)-.004)*.20; else c = mix(vec3(.55,.62,1.35), vec3(1.55,1.6,1.9), exp(-x*3.2))*(1.-x)*2.1;
          gl_FragColor = vec4(max(c*glow,0.), 1.); }` }));
    const s = new THREE.BufferGeometry(); this.hit = new THREE.BufferAttribute(new Float32Array(3), 3); s.setAttribute('position', this.hit);
    this.spark = new THREE.Points(s, new THREE.ShaderMaterial({ ...add, vertexShader: 'uniform float uPx; void main(){ vec4 e = modelViewMatrix*vec4(position,1.); gl_Position = projectionMatrix*e; gl_PointSize = min(uPx*5./-e.z, 260.); }',
      fragmentShader: 'uniform float uFlash; void main(){ vec2 q = gl_PointCoord*2.-1.; q.y *= 1.9; float d = length(q); gl_FragColor = vec4(vec3(.55,.66,1.)*(exp(-d*d*7.)*.34+exp(-d*d*150.)*1.1)*uFlash*smoothstep(1.,.5,d), 1.); }' }));
    for (const m of [this.bolt, this.spark]) { m.frustumCulled = false; m.visible = false; m.renderOrder = 4; scene.add(m); }
    this.makeSplash(scene);
    // Its light on the garden is worked out in useSky (daylight.js), and costs nothing between strikes.
  }
  // Water thrown up where a bolt hits the lake: a tall column, a crown thrown outwards, and a soft cloud of spray that hangs a moment.
  makeSplash(scene) {
    const R = rng(311), n = 900, g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1)), go = new Float32Array(n * 4), look = new Float32Array(n * 4); g.instanceCount = n;
    for (let i = 0; i < n; i++) { const kind = i < 430 ? 0 : i < 850 ? 1 : 2, a = R() * 6.283, up = kind === 0 ? mix(2.0, 9.4, Math.pow(R(), .9)) : kind === 1 ? mix(2.4, 5.4, R()) : mix(.6, 2.6, R()), out = kind === 0 ? mix(.03, .95, R() * R()) : kind === 1 ? mix(1.5, 3.4, R()) : mix(.2, 1.5, R());
      go.set([Math.cos(a) * out, up, Math.sin(a) * out, kind === 1 ? .35 : .12], i * 4); look.set([kind, kind === 2 ? mix(.7, 1.5, R()) : mix(.035, .12, R() * R()) * (kind ? 1 : 1.25), R() * (kind === 0 ? .16 : .06), R()], i * 4); }
    g.setAttribute('aGo', new THREE.InstancedBufferAttribute(go, 4)); g.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 4)); // velocity and starting radius; kind, size, delay, chance
    this.splash = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { uHit: SKY.uHit, uAmb: SKY.uAmb, uFlash: this.lit }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 aGo, aLook; uniform vec4 uHit; varying vec2 vQ; varying float vA, vK;
        void main(){ float t = uHit.z-aLook.z, mist = step(1.5,aLook.x), g = mix(9.8,1.5,mist), drag = mix(1.,exp(-t*1.1),mist); vec3 v = aGo.xyz, q = vec3(uHit.x,.02,uHit.y)+vec3(normalize(v.xz)*aGo.w,0.).xzy+vec3(v.x*t*mix(1.,.8,mist), v.y*t*mix(1.,.62,mist)-.5*g*t*t*mix(1.,.35,mist), v.z*t*mix(1.,.8,mist)); q.x -= mist*t*t*.25;
          vK = mist; vQ = position.xy*2.; vA = step(0.,t)*uHit.w*mix(smoothstep(-.02,.10,q.y), smoothstep(0.,.25,t)*smoothstep(2.6,.4,t)*.05, mist); if (t < 0. || t > 2.8 || (mist < .5 && q.y < -.02)) { gl_Position = vec4(2.,2.,2.,1.); return; }
          vec4 e = viewMatrix*vec4(q,1.); vec3 now = mat3(viewMatrix)*vec3(v.x, v.y-g*t, v.z); vec2 d = normalize(now.xy+1e-4), s = vec2(-d.y,d.x); float len = mix(1.+min(length(now)*.55,4.5), 1.+t*.9, mist), wide = mix(1.,1.+t*.9,mist);
          e.xy += (d*position.y*len+s*position.x*wide)*aLook.y; gl_Position = projectionMatrix*e; }`,
      fragmentShader: `uniform vec3 uAmb; uniform float uFlash; varying vec2 vQ; varying float vA, vK; void main(){ float d = dot(vQ,vQ), a = mix(smoothstep(1.,.25,d), exp(-d*3.)-.05, vK)*vA; if (a < .004) discard; gl_FragColor = vec4(vec3(.86,.93,1.)*(uAmb*.95+.12+uFlash*vec3(.55,.65,.9)), a*mix(.86,1.,vK)); }` }));
    this.splash.frustumCulled = false; this.splash.renderOrder = 4; this.splash.visible = false; scene.add(this.splash); this.prime = 2; this.aspect = 1.6; // drawn once, empty, at the start, so the first strike never waits for its shaders
  }
  strike(eye, near = this.R() < .8) {
    const R = this.R, d = Math.hypot(eye.x - 1, eye.z), V = (x, y, z) => new THREE.Vector3(x, y, z), ahead = V((1 - eye.x) / d, 0, -eye.z / d), side = V(-ahead.z, 0, ahead.x), pos = this.boltPos.array, info = this.boltInfo.array; let k = 0; pos.fill(0); info.fill(0);
    // Close ones land to one side of the crown and a little behind it, so the bolt is seen beside the tree.
    let across = near ? (R() < .5 ? -1 : 1) * (9 + R() * 2.5) : (R() - .5) * 60, back = near ? R() * 5 : 70 + R() * 25;
    // About half of the close ones go for open water, where the splash is in plain view beside the tree.
    if (near && R() < .5) for (let i = 0; i < 40; i++) { const a = (R() < .5 ? -1 : 1) * (4.5 + R() * 6), b = 4 - R() * 13; if (Math.abs(a) < (d + b) * Math.min(.5, .34 * this.aspect) && d + b > 10 && shoreDist(1 + side.x * a + ahead.x * b, side.z * a + ahead.z * b) < -1.6) { across = a; back = b; break; } }
    const x = 1 + side.x * across + ahead.x * back, z = side.z * across + ahead.z * back, y = Math.max(0, height(x, z)), far = Math.hypot(x - eye.x, z - eye.z), size = far / 32, thick = 1.5 + R() * .5, tall = near ? 27 : 60;
    // Split a line in half again and again, nudging each new middle point: jagged at every scale, like the real thing.
    const jag = (a, b, levels, rough) => { let line = [a, b]; for (let l = 0; l < levels; l++) { const out = [line[0]]; for (let i = 1; i < line.length; i++) { const p = line[i - 1], q = line[i], w = p.distanceTo(q) * rough * (l < 2 ? .55 : 1); out.push(p.clone().lerp(q, .5 + (R() - .5) * .25).addScaledVector(side, (R() + R() - 1) * w).addScaledVector(ahead, (R() - .5) * w).add(V(0, (R() - .5) * w * .4, 0)), q); } line = out; } return line; };
    const ribbon = (line, w0, w1, heat, t0, t1, halo) => { const n = line.length, at = (i, m) => { const a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)], u = (b.x - a.x) * side.x + (b.z - a.z) * side.z, v = b.y - a.y, l = Math.hypot(u, v) || 1, t = i / (n - 1), w = mix(w0, w1, t) * m, p = line[i]; pos[k * 3] = p.x - side.x * v / l * w; pos[k * 3 + 1] = p.y + u / l * w; pos[k * 3 + 2] = p.z - side.z * v / l * w; info.set([m, mix(t0, t1, t), heat, halo], k * 4); k++; };
      for (let i = 1; i < n && k + 6 < pos.length / 3; i++) { at(i - 1, -1); at(i - 1, 1); at(i, -1); at(i, -1); at(i - 1, 1); at(i, 1); } };
    const draw = (line, w, end, heat, t0, t1) => { ribbon(line, w * size * thick, end * size * thick, heat, t0, t1, 0); const soft = line.filter((_, i) => i % 8 === 0 || i === line.length - 1).map((p, i, a) => i && i < a.length - 1 ? p.clone().multiplyScalar(2).add(a[i - 1]).add(a[i + 1]).multiplyScalar(.25) : p); ribbon(soft, (.25 + w * 9) * size * thick, (.12 + end * 9) * size * thick, heat, t0, t1, 1); };
    const fork = (line, count, w, heat, long, t0, t1, deep) => { for (let i = 0; i < count; i++) { const f = .08 + R() * .72, a = line[f * (line.length - 1) | 0], t = mix(t0, t1, f), m = R() < .5 ? -1 : 1, l = long * (.35 + R() * .9) * (1 - f * .35), b = a.clone().addScaledVector(side, m * l * (.35 + R() * .5)).addScaledVector(ahead, (R() - .5) * l * .4).add(V(0, -l * (.55 + R() * .4), 0));
      if (b.y < y + .4) b.y = y + .4 + R(); const limb = jag(a, b, deep ? 5 : 4, .30), e = Math.min(1, t + l / tall); draw(limb, w, .0085, heat, t, e); if (deep) fork(limb, 1 + R() * 3 | 0, Math.max(.0095, w * .6), heat * .55, l * .45, t, e, false); } };
    const main = jag(V(x + side.x * (R() - .5) * 5, y + tall, z + side.z * (R() - .5) * 5), V(x, y, z), 8, .25);
    draw(main, .034, .026, 1, 0, 1); fork(main, 8 + R() * 5 | 0, .016, .5, tall * .26, 0, 1, true);
    this.boltPos.needsUpdate = this.boltInfo.needsUpdate = true; this.hit.setXYZ(0, x, y + .12, z); this.hit.needsUpdate = true; this.age = -LEAD; this.power = .85 + R() * .15; this.near = near; this.at = V(x, y, z); this.top = main[0].clone().setY(y + tall * (near ? .58 : .5));
    const mid = main[main.length * .62 | 0]; SKY.uBoltHi.value.copy(mid).addScaledVector(ahead, -1.5);
    this.wet = near && shoreDist(x, z) < -.7; if (this.calm) this.wet = false;
    this.sound = { near, water: this.wet, pan: clamp(across / 14, -1, 1), lead: LEAD }; this.onRumble?.(this.sound);
  }
  // Weather rolls in over a few seconds. Snow takes longer to settle, and longer to melt.
  update(dt, eye) {
    const now = () => this.rain + this.snow * 10 + this.storm * 100 + this.gale * 1000, before = now(), k = this.kind, wet = k === 'rain' || k === 'storm';
    this.rain = approach(this.rain, wet ? 1 : 0, dt / 4); this.snow = approach(this.snow, k === 'snow' ? 1 : 0, dt / 5);
    this.storm = approach(this.storm, k === 'storm' ? 1 : 0, dt / 6); this.gale = approach(this.gale, k === 'storm' ? 1.5 : k === 'windy' ? 1 : 0, dt / 5);
    SKY.uRain.value = this.rain; SKY.uFall.value = this.snow; WIND.gale.value = this.gale; this.dense.value = this.rain * (.62 + .38 * this.storm);
    SKY.uWet.value = approach(SKY.uWet.value, wet ? 1 : 0, dt / (wet ? 9 : 22));
    SKY.uSnow.value = approach(SKY.uSnow.value, k === 'snow' ? 1 : 0, dt / (k === 'snow' ? 38 : wet ? 9 : 24));
    this.vel.value.set(-1.3 - 4.6 * this.storm, -11.5 - 2.5 * this.storm, .4 + 1.3 * this.storm); this.move.value.addScaledVector(this.vel.value, dt);
    this.blow.value.addScaledVector(this.gust.set(-3.6 * this.gale, -.35 - .25 * this.gale, 1.1 * this.gale), dt);
    this.mid.value.set(eye.x * .45, 6.5, eye.z * .45);
    // One strike every 11 to 25 seconds. Only the thunder remains if motion is reduced.
    const before0 = this.age < 0; this.age += dt; if (before0 && this.age >= 0) this.onStrike?.(this.sound);
    if (this.storm > .9 && k === 'storm' && (this.next -= dt) < 0) { this.next = 11 + this.R() * 14; this.strike(eye); }
    const a = this.age, lit = this.lit.value = a < 0 || a > 2 || this.calm ? 0 : this.power * smooth(0, .08, a) * (.8 * Math.exp(-Math.max(0, a - .1) / .22) + .2 * Math.exp(-a / .6));
    this.boltAge.value = a; this.bolt.visible = a > -.34 && a < 2.2 && !this.calm; this.spark.visible = lit > .01 && this.near;
    if (this.wet && a >= 0) SKY.uHit.value.set(this.at.x, this.at.z, a, 1); else SKY.uHit.value.set(0, 0, 99, 0);
    this.splash.visible = this.wet && a >= 0 && a < 3; if (this.prime > 0) { this.prime--; this.bolt.visible = this.spark.visible = this.splash.visible = true; }
    SKY.uBolt.value.set(this.at.x, this.at.y, this.at.z, this.near ? lit : 0); const u = this.gust.subVectors(this.top, eye).normalize(), b = u.dot(eye); u.multiplyScalar(-b + Math.sqrt(Math.max(0, b * b - eye.lengthSq() + DOME * DOME))).add(eye).normalize(); /* where that line meets the sky dome */ SKY.uBoltSky.value.set(this.gust.x, this.gust.y, this.gust.z, lit);
    this.drops.visible = this.splashes.visible = this.rain > .01; this.flakes.visible = this.snow > .01; this.petals.visible = this.gale > .02;
    return before !== now(); // true while the sky is changing
  }
}
