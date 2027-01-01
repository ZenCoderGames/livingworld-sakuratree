import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { makeSky } from './sky.js';
import { Daylight, useSky, clockText } from './daylight.js';
import { makeGround, height } from './ground.js';
import { makeTree, blossomTexture } from './tree.js';
import { makeBirds } from './birds.js';
import { makeProps, treeSpots } from './props.js';
import { makePond } from './pond.js';
import { makeWater } from './water.js';
import { TIME, EYE, WIND, SOLID, gust } from './wind.js';
import { Sound } from './sound.js';
import { Weather } from './weather.js';
import { NearFirst } from './util.js';

const canvas = document.getElementById('view'), msg = document.getElementById('msg');
// Work on the scene is cut into steps, with a pause before each so the loading bar can be drawn. ms is a typical time for the step;
// the bar glides that long, corrected by how fast this computer got through the steps before.
const paint = () => new Promise(r => { const t = setTimeout(r, 90); requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); r(); })); });
let began = 0, due = 0, tempo = 1, name = '';
async function step(to, ms, say) {
  const now = performance.now(); if (due) { if (due >= 300) tempo = tempo * .4 + .6 * Math.min(8, Math.max(.3, (now - began) / due)); performance.measure('load: ' + name, { start: began, end: now }); }
  window.loading.to(to, ms * tempo, say); await paint(); began = performance.now(); due = ms; name = say || String(to);
}
await step(.27, 60, 'Growing the tree…');

const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.NoToneMapping; // tone is shaped in the final pass
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const small = Math.min(innerWidth, innerHeight) < 600;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2('#e9c9cc', .0105);
const camera = new THREE.PerspectiveCamera(40, 1, .1, 900);

const sun = new THREE.DirectionalLight('#ffd9b0', 3.3);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(small ? 2048 : 4096);
Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 5, far: 85 });
sun.shadow.bias = -.0006; sun.shadow.normalBias = .03; sun.shadow.radius = 3; sun.shadow.intensity = .82;
const front = new THREE.DirectionalLight('#dcd2ff', .55); front.position.set(3, 5, 14);
const hemi = new THREE.HemisphereLight('#dcd8f4', '#8c7a62', 1.75);
scene.add(sun, front, hemi);

await step(.40, 600);
const tex = blossomTexture();
const tree = makeTree(tex);
await step(.41, 15);
const birds = makeBirds([...tree.userData.perches, ...treeSpots()]), pond = makePond();
await step(.43, 50, 'Filling the lake…');
const lake = makeWater(small ? 768 : 1280);
await step(.56, 740, 'Planting the garden…');
const props = makeProps(tex);
await step(.71, 900);
const land = makeGround();
await step(.72, 40);
scene.add(makeSky(), land, tree, birds, props, lake, pond);
scene.traverse(o => { if (o.material) useSky(o.material); });
const cards = []; scene.traverse(o => { if (o.isInstancedMesh && ['leaf', 'blossom'].includes(o.material.userData.wind)) { cards.push(o); const all = o.count, far = o.material.userData.wind === 'leaf'; o.onBeforeRender = (r, s, cam) => { o.count = Math.ceil(all * (cam === camera ? (far ? .74 : 1) : (far ? .5 : .62))); }; o.onAfterRender = () => { o.count = all; }; /* nearest first, so what is left out is the hidden back of the crown */ if (o.material.userData.wind === 'leaf' && o.boundingSphere.center.length() - o.boundingSphere.radius > 9) o.receiveShadow = false; } }); // no shadow reaches the far trees
const nearFirst = new NearFirst(cards);
const day = new Daylight({ key: sun, front, hemi }, scene), weather = new Weather(scene, matchMedia('(prefers-reduced-motion: reduce)').matches);
weather.onRumble = s => { if (on) sound.rumble(s); }; weather.onStrike = s => { if (on) sound.thunder(s); };
const sky = () => { for (const k of ['rain', 'snow', 'storm', 'gale']) day[k] = weather[k]; birds.userData.flight.storm = weather.storm; };
camera.layers.enable(1);
{ const l = lake.userData.reflector.getReflectionCamera(camera).layers; l.disable(1); l.enable(2); } // the mirror image skips grass blades and single flowers (layer 1) and uses light copies of the wood and ground (layer 2)
{ const S = renderer.shadowMap, cast = S.render; S.render = (lights, sc, cam) => { cam.layers.enable(2); cast.call(S, lights, sc, cam); if (cam === camera) cam.layers.disable(2); }; } // so do the shadows
EYE.value = camera.position;

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
// One broken or extremely bright pixel would be spread over the whole screen by the glow below, as a white flash. None gets past here.
composer.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null } }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; bool ok(vec3 c){ return c.r >= 0. && c.g >= 0. && c.b >= 0. && c.r < 100. && c.g < 100. && c.b < 100.; }
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; if (!ok(c)) { c = texture2D(tDiffuse, vUv+vec2(.004)).rgb; if (!ok(c)) c = vec3(.4); } gl_FragColor = vec4(min(c, 5.), 1.); }` }));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), .22, .75, .86));
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      vec3 k = max(c-.72, 0.); c = min(c, .72) + .28*(1.-exp(-k/.28)); // soft shoulder
      float l = dot(c, vec3(.2126,.7152,.0722));
      c = mix(c, c*vec3(.95,.95,1.07), (1.-smoothstep(0.,.35,l))*.7);  // cool shadows
      c = max(mix(vec3(l), c, 1.10), 0.);
      vec2 q = vUv-.5; c *= 1.-dot(q,q)*.38;
      c = mix(c*12.92, 1.055*pow(max(c,1e-5),vec3(1./2.4))-.055, step(.0031308,c));
      gl_FragColor = vec4(c,1.);
    }`
}));

const smoothEdges = new ShaderPass({ ...FXAAShader, fragmentShader: FXAAShader.fragmentShader.replace(/gl_FragColor = ([^;]*);/, 'gl_FragColor = mix(texture2D(tDiffuse, vUv), $1, .65);') }); /* part strength, so small petals survive */ smoothEdges.enabled = false; composer.addPass(smoothEdges); // stands in for the costly edge smoothing at the lighter quality levels

// --- Camera: a slow drift, plus zoom by wheel, pinch, keys or buttons ---
const HOME = 25, NEAR = HOME, FAR = 33; // opens on the closest view; zooming only widens it
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const target = new THREE.Vector3(), clampZoom = d => Math.min(FAR, Math.max(NEAR, d));
let want = HOME, dist = HOME, clock = 0;
let turn = 0, tilt = 0, turnTo = 0, tiltTo = 0; // where the viewer has rotated to, and where they are heading

function aim(t) {
  const wide = Math.min(1, Math.max(0, camera.aspect - .75)), k = calm ? 0 : 1;
  const yaw = .15 + turn + k * (.085 * Math.sin(t * .071) + .03 * Math.sin(t * .113 + 1));
  const lift = k * .35 * Math.sin(t * .053 + .5), d = dist, front = .5 + .5 * Math.cos(turn);
  target.set((.9 + wide * .5) * front, 3.95, 0);
  const x = target.x + Math.sin(yaw) * d * Math.cos(tilt), z = Math.cos(yaw) * d * Math.cos(tilt);
  const y = 2.75 + lift + (d - 16.5) * .13 + Math.sin(tilt) * d;
  camera.position.set(x, Math.max(y, Math.max(0, height(x, z)) + 2.3), z);
  camera.lookAt(target);
  if (window.dbg?.probe) window.dbg.probe(camera, birds.userData.flight);
}
const zoomIn = document.getElementById('in'), zoomOut = document.getElementById('out');
function showZoom() { zoomIn.setAttribute('aria-disabled', want <= NEAR); zoomOut.setAttribute('aria-disabled', want >= FAR); }
const zoomBy = f => { want = clampZoom(want * f); showZoom(); wake(); };
showZoom();
const rotateBy = (dx, dy = 0) => { turnTo += dx; tiltTo = Math.min(.62, Math.max(-.04, tiltTo + dy)); wake(); };
canvas.addEventListener('wheel', e => { e.preventDefault(); zoomBy(Math.exp(Math.max(-80, Math.min(80, e.deltaY * (e.deltaMode ? 30 : 1))) * .0016)); }, { passive: false });
const fingers = new Map();
let gap = 0;
const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
canvas.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button) return;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size === 2) gap = spread(); canvas.classList.add('held'); wake();
});
canvas.addEventListener('pointermove', e => {
  const was = fingers.get(e.pointerId); if (!was) return wake();
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (fingers.size === 1) { const s = 4.2 / Math.max(500, Math.min(innerWidth, 1100)); rotateBy((was[0] - e.clientX) * s, (e.clientY - was[1]) * s * .7); }
  if (fingers.size === 2) { const s = spread(); if (gap && s) zoomBy(gap / s); gap = s; }
});
for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(n, e => { fingers.delete(e.pointerId); gap = 0; if (!fingers.size) canvas.classList.remove('held'); });
// Slow revolve: one full circle in about two and a half minutes. It eases in and out, and waits while the viewer is dragging.
const LAP = 150, orbitBtn = document.getElementById('orbit'); let orbiting = false, pace = 0;
function setOrbit(v) { orbiting = v; orbitBtn.setAttribute('aria-pressed', v); }
orbitBtn.addEventListener('click', () => { setOrbit(!orbiting); wake(); });
function resetView() { setOrbit(false); pace = 0; want = HOME; showZoom(); turnTo = Math.round(turnTo / (Math.PI * 2)) * Math.PI * 2; tiltTo = 0; wake(); }
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '+' || e.key === '=') zoomBy(.92); else if (e.key === '-' || e.key === '_') zoomBy(1 / .92); else if (e.key === '0') resetView();
  else if (e.target !== slider && /^Arrow/.test(e.key)) rotateBy({ ArrowLeft: -.16, ArrowRight: .16 }[e.key] || 0, { ArrowUp: .08, ArrowDown: -.08 }[e.key] || 0);
});
zoomIn.addEventListener('click', () => zoomBy(.9));
zoomOut.addEventListener('click', () => zoomBy(1 / .9));

// Controls fade away while nobody is using them.
const ui = document.getElementById('ui');
let idle;
function wake() { ui.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => ui.classList.add('idle'), 3500); }

// --- Sound is on from the start. Most browsers hold it back until the first tap, click or key press, so then it begins on that. ---
const snd = document.getElementById('snd'), right = new THREE.Vector3();
let audio = null, sound = null, on = false, timer = 0, sleep = 0, muted = false, begun = 0;
function label() {
  const ask = !on && !muted;
  snd.setAttribute('aria-label', on ? 'Mute sound' : ask ? 'Tap for sound' : 'Turn sound on'); snd.classList.toggle('on', on);
  snd.classList.toggle('ask', ask); ui.classList.toggle('ask', ask);
}
function begin() {
  if (on || muted || audio.state !== 'running') return;
  sound ??= new Sound(audio); if (!timer) { sound.schedule(); timer = setInterval(() => sound.schedule(), 500); }
  sound.fade(1, 2.4); on = true; begun = performance.now(); label();
}
function setSound(next) {
  clearTimeout(sleep); muted = !next;
  if (next) {
    try { if (!audio) { audio = new (window.AudioContext || window.webkitAudioContext)(); audio.addEventListener('statechange', begin); } audio.resume().catch(() => {}); begin(); } catch {}
  } else if (on) {
    sound.fade(0, .5); on = false;
    sleep = setTimeout(() => { clearInterval(timer); timer = 0; audio.suspend(); }, 900);
  }
  label();
}
snd.addEventListener('click', () => { if (on && performance.now() - begun < 600) return; /* this same click let the sound begin */ setSound(!on); });
const first = e => { if (!on && !muted && !snd.contains(e.target) && !(e.key && /^(m|Tab|Escape)$/i.test(e.key))) setSound(true); };
for (const n of ['pointerdown', 'pointerup', 'keydown']) addEventListener(n, first);
addEventListener('keydown', e => { if (/^m$/i.test(e.key) && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { setSound(!on); wake(); } });
label();

// --- Time of day ---
const slider = document.getElementById('time'), clockEl = document.getElementById('clock'), playBtn = document.getElementById('play');
const DAY_MINUTES = 8; // how long a whole day takes while time is running
let hour = 8.6, playing = !calm, shown = '';
function setHour(h) {
  hour = (h + 24) % 24; day.set(hour); props.userData.light(day.night); birds.userData.flight.night = day.night;
  const text = clockText(hour); if (text !== shown) { shown = text; clockEl.textContent = text; slider.value = hour; slider.setAttribute('aria-valuetext', text); }
}
const showPlay = () => { playBtn.classList.toggle('on', playing); playBtn.setAttribute('aria-label', playing ? 'Pause time' : 'Let time pass'); };
slider.addEventListener('input', () => { setHour(+slider.value); wake(); });
playBtn.addEventListener('click', () => { playing = !playing; showPlay(); wake(); });
showPlay();

const speeds = [...document.querySelectorAll('[data-speed]')];
let speed = 1;
function setSpeed(v) { speed = v; speeds.forEach(b => b.setAttribute('aria-pressed', +b.dataset.speed === v)); }
speeds.forEach(b => b.addEventListener('click', () => { setSpeed(+b.dataset.speed); playing = true; showPlay(); wake(); })); // choosing a speed also starts time

// --- Weather ---
const skies = [...document.querySelectorAll('[data-weather]')];
function setWeather(kind) { weather.kind = kind; if (best[kind] < level && !settled) setLevel(best[kind]); skies.forEach(b => b.setAttribute('aria-pressed', b.dataset.weather === kind)); }
skies.forEach(b => b.addEventListener('click', () => { setWeather(b.dataset.weather); wake(); }));

// --- Size and quality. The aim is 60 frames a second: when frames run slow, step down this list, extras first and sharpness last ---
const reflector = lake.userData.reflector, dpr = Math.min(Math.max(devicePixelRatio, 1.25), 2), least = Math.min(.75, .75 * devicePixelRatio) / dpr;
// smooth: edge samples per pixel, a big part of the cost on built-in graphics; 0 uses the cheap pass instead. grass: share of the blades drawn. res: sharpness. mirror: sharpness of the reflection. every: frames between redraws of the reflection. shadow: frames between redraws of the shadows.
const LEVELS = [[1, .8, 1, 4, 1, 4], [1, .6, 2, 6, 1, 2], [.88, .5, 2, 8, .9, 2], [.80, .5, 2, 10, .8, 0], [.70, .45, 2, 12, .7, 0], [.60, .4, 3, 18, .6, 0], [.50, .35, 3, 24, .5, 0]].map(([res, mirror, every, shadow, grass, smooth]) => ({ smooth, res: Math.max(res, least), mirror, every, shadow, grass }));
for (const t of scene.getObjectByName('grass').children) t.onBeforeRender = (r, s, cam) => { const b = t.boundingSphere, d = b.center.distanceTo(cam.position) - b.radius; t.count = Math.round(t.userData.all * LEVELS[level].grass * (1 - .5 * Math.min(1, Math.max(0, (d - 12) / 18)))); }; // far blades are thinner than a pixel, so fewer will do
let level = 0, warm = 1, frame = 0, drawMirror = true;
const mirrorPass = reflector.onBeforeRender; reflector.onBeforeRender = (...a) => { if (drawMirror) mirrorPass.apply(reflector, a); };
function size() {
  const w = innerWidth, h = innerHeight, L = LEVELS[level], r = dpr * L.res;
  for (const t of [composer.renderTarget1, composer.renderTarget2]) if (t.samples !== L.smooth) { t.samples = L.smooth; t.dispose(); }
  SOLID.uVeil.value = L.smooth ? 1 : 0; smoothEdges.enabled = !L.smooth; smoothEdges.uniforms.resolution.value.set(1 / Math.floor(w * r), 1 / Math.floor(h * r));
  renderer.setPixelRatio(r); composer.setPixelRatio(r);
  renderer.setSize(w, h, false); composer.setSize(w, h);
  const s = Math.round((small ? 768 : 1280) * L.mirror); reflector.getRenderTarget().setSize(s, Math.round(s * .6));
  props.userData.flies.value = h * r; weather.px.value = h * r * 1.37;
  camera.aspect = weather.aspect = w / h;
  camera.fov = 47 - 7 * Math.min(1, Math.max(0, camera.aspect - .75));
  camera.updateProjectionMatrix();
}
// Resizing wipes the canvas, so always draw again before the browser can show the empty one.
function resize() { size(); drawMirror = true; draw(TIME.value, 0); }
function draw(t, dt) {
  WIND.t.value += Math.max(0, t - TIME.value) * (1 + 1.1 * WIND.gale.value); TIME.value = t;
  const changing = weather.update(dt, camera.position); sky();
  if (changing && !playing) setHour(hour);
  if (playing && dt) setHour(hour + dt * speed * 24 / (DAY_MINUTES * 60));
  dist += (want - dist) * (1 - Math.exp(-dt * 4.5));
  pace += ((orbiting && !fingers.size ? 1 : 0) - pace) * (1 - Math.exp(-dt * 1.4)); turnTo += pace * dt * Math.PI * 2 / LAP;
  const ease = 1 - Math.exp(-dt * 6); turn += (turnTo - turn) * ease; tilt += (tiltTo - tilt) * ease;
  aim(t); nearFirst.update(camera.position);
  birds.userData.update(dt, camera.position); pond.userData.update(dt, camera);
  if (on) sound.follow(dt, gust(0, 0, t), birds.userData.flight.birds, camera.position, right.setFromMatrixColumn(camera.matrixWorld, 0), day.night, weather.rain, weather.snow, weather.gale, weather.storm);
  composer.render(dt);
}

renderer.shadowMap.autoUpdate = false;
let last = 0, bad = 0, startPace = 0, startLevel = 0, since = 0, settled = false, fpsTime = 0, fpsFrames = 0;
const times = [], best = {}, fpsEl = document.getElementById('fps'); // best: the level each kind of weather runs well at
function setLevel(v) { if (v === level) return; level = v; times.length = since = 0; bad = 0; warm = .35; resize(); }
function loop(now) {
  requestAnimationFrame(loop);
  const raw = (now - last) / 1000, dt = Math.min(raw, .1), L = LEVELS[level]; last = now; clock += dt; frame++;
  drawMirror = frame % L.every === 0; if (frame % L.shadow === (L.every > 1 ? 1 : 0)) renderer.shadowMap.needsUpdate = true; // never both heavy jobs in one frame where that can be helped
  draw(clock, dt);
  if (raw > .5) { fpsTime = fpsFrames = times.length = 0; return; } // the tab was in the background
  fpsTime += raw; fpsFrames++; if (fpsTime >= .5) { fpsEl.dataset.level = level; fpsEl.textContent = Math.round(fpsFrames / fpsTime) + ' fps'; fpsTime = fpsFrames = 0; }
  if (warm > 0) { warm -= raw; return; }
  if (settled) return;
  // Judged by time, not by a count of frames, so a slow computer does not wait longest for help.
  times.push(raw); since += raw; if (times.length < 45 && (since < .8 || times.length < 8)) return;
  // The average without the slowest few frames, and two slow spells in a row unless it is very slow, so one hiccup never costs sharpness.
  const keep = Math.ceil(times.length * .92), pace = times.sort((a, b) => a - b).slice(0, keep).reduce((a, b) => a + b) / keep; times.length = since = 0;
  if (pace < .0176) { bad = 0; best[weather.kind] = level; return; }
  if (++bad < 2 && pace < .030) return;
  if (!startPace) { startPace = pace; startLevel = level; }
  if (level < LEVELS.length - 1) setLevel(Math.min(LEVELS.length - 1, level + (pace > .045 ? 3 : pace > .025 ? 2 : 1)));
  else { if (startLevel < level && pace > startPace * .93) setLevel(startLevel); settled = true; } // lower quality did not help, so the screen or browser sets the pace: go back
}
// Behind the loading message, time a few real frames and start at a quality this computer can keep up with.
function probe() {
  const gl = renderer.getContext(), px = new Uint8Array(4), begun = performance.now();
  const cost = () => { let sum = 0; for (let i = 0; i < 4; i++) { const t = performance.now(); drawMirror = i % LEVELS[level].every === 0; draw(0, 0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); /* waits for the graphics chip */ if (i) sum += performance.now() - t; if (sum > 700) return sum / i; } return sum / 3; };
  while (level < LEVELS.length - 1) { const ms = cost(); if (ms < 15) break; level = Math.min(LEVELS.length - 1, level + (ms > 45 ? 3 : ms > 25 ? 2 : 1)); size(); if (performance.now() - begun > 1500) break; }
  drawMirror = true; draw(0, 0);
}
setHour(hour);
aim(0); nearFirst.update(camera.position, true);
size();
// The graphics card prepares its programs side by side, so here the bar counts the finished ones.
await step(.73, 80, 'Painting the light…');
{ const kept = renderer.getRenderTarget(); renderer.setRenderTarget(composer.renderTarget1); const all = [...renderer.compile(scene, camera)]; renderer.setRenderTarget(kept);
  const until = performance.now() + 20000; for (let left = all.length; left && performance.now() < until;) { left = all.filter(m => { const p = renderer.properties.get(m).currentProgram; return p && !p.isReady(); }).length; window.loading.to(.73 + .12 * (1 - left / all.length), 150); await new Promise(r => setTimeout(r, 15)); } }
await step(.93, 700);
renderer.shadowMap.needsUpdate = true;
draw(0, 0);
await step(.99, 900, 'Almost there…');
if (!/^#(debug|full)$/.test(location.hash)) probe();
await step(1, 120); await new Promise(r => setTimeout(r, 160));
let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(resize, 80); });
canvas.classList.add('on'); msg.remove(); ui.hidden = false; wake(); if (location.hash !== '#debug') setSound(true);
if (location.hash === '#debug') window.dbg = { setHour, turn: v => { turn = turnTo = v; }, tilt: v => { tilt = tiltTo = v; }, level: () => level, setLevel, step: d => { draw(TIME.value + d, d); return hour; }, weather: k => { setWeather(k); weather.next = 9; weather.update(60, camera.position); weather.update(0, camera.position); sky(); setHour(hour); }, strike: (near, age = .1, water) => { let k = 0; do weather.strike(camera.position, near); while (water !== undefined && weather.wet !== water && ++k < 200); weather.age = age - .0001; weather.update(.0001, camera.position); sky(); setHour(hour); }, pond, size, resize, skip: s => { for (let i = 0; i < s * 20; i++) pond.userData.update(.05); }, state: () => ({ orbiting, hour, playing, speed, turnTo, tiltTo, want, weather: weather.kind, muted }), info: () => { const i = renderer.info; i.autoReset = false; i.reset(); draw(3, 0); return { tris: i.render.triangles, calls: i.render.calls}; }, composer, camera, weatherNow: weather, shadow: () => { renderer.shadowMap.needsUpdate = true; }, lake, scene, cpu: () => { const t = performance.now(), r = composer.render; composer.render = () => {}; for (let i = 0; i < 300; i++) draw(TIME.value + .016, .016); composer.render = r; return 'script ms per frame ' + ((performance.now() - t) / 300).toFixed(2); }, sound: () => ({ on, muted, state: audio?.state, gain: sound?.out.gain.value }), Sound, gust, renderer, scene, play: v => { playing = v; }, setZoom: d => { want = dist = clampZoom(d); }, getZoom: () => want, birds, shot: t => { while (birds.userData.flight.t < t - 1e-6) birds.userData.flight.update(1 / 60, camera.position); renderer.shadowMap.needsUpdate = true; draw(t, 0); return canvas.toDataURL('image/png'); } };
else requestAnimationFrame(t => { last = t; loop(t); });
window.__ready = true;
