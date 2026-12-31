import { rng, mix, clamp, smooth } from './util.js';

// Every sound is made in the browser: no audio files. ---- Levels: safe to change ----
export const LEVELS = { master: 1.5, music: .66, wind: .30, leaves: .07, water: .26, birds: .55, crickets: .16, rain: .28, snow: .20, gale: .30, thunder: 1.42, strike: 1.15 };

const BEAT = .94, BAR = 8; // slow: about eight seconds a bar
// Notes from one five-note scale (D E G A B), so any order sounds at rest.
const TUNE = [62, 64, 67, 69, 71, 74, 76, 79, 81, 83];
const CHORDS = [{ bass: 50, pad: [50, 57, 64, 67], home: [62, 69, 74] }, { bass: 43, pad: [43, 55, 62, 71], home: [67, 71, 74] }, { bass: 52, pad: [52, 59, 62, 67], home: [64, 67, 71] }, { bass: 45, pad: [45, 57, 62, 64], home: [64, 69, 76] }, { bass: 47, pad: [47, 55, 62, 69], home: [62, 71, 74] }, { bass: 43, pad: [43, 57, 62, 71], home: [67, 74, 79] }];
const RHYTHMS = [[0, 1, 2, 4], [0, .5, 1, 3, 5], [0, 2, 3, 3.5, 4], [0, 1.5, 3, 6], [1, 2, 2.5, 3, 5, 6], [0, 3, 4]];
const hz = m => 440 * 2 ** ((m - 69) / 12);

export class Sound {
  constructor(ctx, seed = Date.now() % 1e6) {
    this.ctx = ctx; this.R = rng(seed); this.strings = new Map(); this.bar = 0; this.lastTwitter = -9; this.state = new Map();
    const g = (v, to) => { const n = ctx.createGain(); n.gain.value = v; n.connect(to); return n; };
    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -10; limit.ratio.value = 8; limit.attack.value = .005; limit.release.value = .3; // Last in line, a soft ceiling: quiet sound passes unchanged and nothing, thunder included, can reach the point of clipping.
    const soft = ctx.createWaveShaper(), half = ctx.createGain(); half.gain.value = .5; soft.curve = Float32Array.from({ length: 2049 }, (_, i) => { const x = (i / 1024 - 1) * 2, a = Math.abs(x); return Math.sign(x) * (a < .6 ? a : .6 + .34 * Math.tanh((a - .6) / .34)); }); limit.connect(half).connect(soft).connect(ctx.destination);
    this.out = g(0, limit);
    // Thunder has its own way out, so it can be far louder than the rest without the main limiter pulling everything down.
    const roof = ctx.createDynamicsCompressor(); roof.threshold.value = -9; roof.ratio.value = 5; roof.knee.value = 12; roof.attack.value = .004; roof.release.value = .35; roof.connect(half); this.loud = g(0, roof); this.slam = g(0, half); /* the strike goes straight to the soft ceiling */
    // A soft outdoor echo.
    const len = ctx.sampleRate * 3.4 | 0, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let lp = 0; for (let i = 0; i < len; i++) { const k = i / len; lp += ((this.R() * 2 - 1) - lp) * mix(.55, .08, k); d[i] = lp * (1 - k) ** 2.6 * Math.min(1, i / 700); } }
    const echo = ctx.createConvolver(); echo.buffer = ir; echo.connect(this.out);
    this.bed = g(1, this.out); this.music = g(LEVELS.music, this.bed); this.musicEcho = g(.55, echo); this.music.connect(this.musicEcho);
    this.birds = g(LEVELS.birds, this.out); this.birds.connect(g(.7, echo));
    this.waterBus = g(LEVELS.water, this.out); this.waterBus.connect(g(.2, echo));

    // Wind: a low breath and a bright rustle, both driven by the same gusts that move the tree.
    const noise = this.noise = this.makeNoise(7);
    const bed = (type, f, q, to) => { const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(); s.buffer = noise; s.loop = true; s.loopStart = 0; b.type = type; b.frequency.value = f; b.Q.value = q; s.connect(b); b.connect(to); s.start(0, this.R() * 6); return b; };
    this.windGain = g(.3, g(LEVELS.wind, this.bed)); this.windTone = bed('bandpass', 260, .6, this.windGain);
    this.leafGain = g(.1, g(LEVELS.leaves, this.bed)); bed('highpass', 2600, .3, this.leafGain);
    // Water: two bands that swell at different slow speeds, so the lapping never repeats exactly.
    for (const [f, q, rate, depth, base] of [[420, .9, .23, .30, .42], [880, 1.3, .37, .16, .2], [1500, 1.6, .29, .05, .06]]) {
      const a = g(base, this.waterBus), o = ctx.createOscillator(), o2 = ctx.createOscillator(), d = g(depth * .6, a.gain), d2 = g(depth * .4, a.gain);
      o.frequency.value = rate; o2.frequency.value = rate * 1.618; o.connect(d); o2.connect(d2); o.start(); o2.start(); bed('bandpass', f, q, a);
    }
    // Rain, kept warm and close: a low rounded wash, soft pats on leaves and earth, and a faint shimmer from the lake.
    // Everything passes two gentle treble cuts, so no drop has a hard edge.
    this.rainGain = g(0, g(LEVELS.rain, this.bed)); const cut = f => { const b = ctx.createBiquadFilter(); b.type = 'lowpass'; b.frequency.value = f; b.Q.value = -3; return b; };
    const warm = cut(3600), warm2 = cut(5200); warm.connect(warm2).connect(this.rainGain);
    const wash = g(1, warm); bed('lowpass', 420, .2, g(.30, wash)); bed('bandpass', 1250, .3, g(.40, wash));
    const loop = (buf, v) => { const n = ctx.createBufferSource(), a = g(v, warm); n.buffer = buf; n.loop = true; n.connect(a); n.start(); return a; };
    loop(this.makePatter(17), 1.7); const lake = loop(this.makeLakeRain(13), 2.2);
    for (const [rate, depth, to] of [[.13, .35, lake.gain], [.31, .2, lake.gain], [.07, .16, wash.gain], [.17, .08, wash.gain]]) { const l = ctx.createOscillator(); l.frequency.value = rate; l.connect(g(depth, to)); l.start(); }
    this.snowGain = g(0, g(LEVELS.snow, this.out)); const hush = g(.5, this.snowGain); bed('bandpass', 620, 3.2, hush); bed('bandpass', 980, 5, g(.3, this.snowGain));
    { const l = ctx.createOscillator(); l.frequency.value = .11; l.connect(g(.28, hush.gain)); l.start(); }
    this.rain = this.snow = this.gale = 0; this.nextGlint = 0;
    // Strong wind: a deep push and two hollow, whistling notes that bend with the gusts.
    this.galeGain = g(0, g(LEVELS.gale, this.bed)); bed('lowpass', 210, .4, g(.9, this.galeGain)); this.howl = [[430, 7, .30], [690, 9, .13]].map(([f, q, v]) => ({ f, b: bed('bandpass', f, q, g(v * 2.2, this.galeGain)) }));
    // The deepest rumble takes most of the headroom but few speakers play it, so it is trimmed and the growl above it lifted: louder to the ear at the same peak.
    const eq = (type, f, v, q = .7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.gain.value = v; b.Q.value = q; return b; };
    const deep = eq('lowshelf', 130, -5), body = eq('peaking', 620, 9, .55); this.thunderBus = g(LEVELS.thunder, deep); deep.connect(body).connect(this.loud);
    // The strike itself is mostly bass. Gentle overdrive adds overtones, so the weight of it also comes through on small speakers.
    const drive = ctx.createWaveShaper(); drive.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 1.9) * .84); drive.oversample = '2x'; this.strikeBus = g(LEVELS.strike, drive); const soften = eq('lowpass', 6000, 0, .5); drive.connect(soften); soften.connect(this.slam); this.thunderBus.connect(g(.2, echo));
    // Night insects: three thin tones, each pulsing at its own pace.
    this.crickets = g(0, g(LEVELS.crickets, this.out)); this.night = 0;
    for (const [f, trill, phrase, level, pan] of [[4180, 31, .62, .10, -.6], [3650, 24, .41, .08, .5], [4720, 38, .93, .05, .1]]) {
      const o = ctx.createOscillator(), a = g(level, this.crickets), b = ctx.createGain(), p = ctx.createStereoPanner(); p.pan.value = pan; o.frequency.value = f; b.gain.value = .25; a.gain.value = level * .5;
      o.connect(b).connect(p).connect(a); o.start();
      for (const [rate, depth, to] of [[trill, .25, b.gain], [phrase, level * .5, a.gain]]) { const l = ctx.createOscillator(); l.frequency.value = rate; l.connect(g(depth, to)); l.start(); }
    }
    this.nextBar = ctx.currentTime + 1.2; this.nextDrop = ctx.currentTime + 2; this.nextCall = ctx.currentTime + 9;
  }
  fade(to, sec) { const t = this.ctx.currentTime; for (const { gain: p } of [this.out, this.loud, this.slam]) { p.cancelScheduledValues(t); p.setTargetAtTime(to * LEVELS.master, t, sec / 3); } }
  makeNoise(sec) {
    const { ctx, R } = this, n = ctx.sampleRate * sec | 0, x = ctx.sampleRate * .6 | 0, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0), raw = new Float32Array(n + x);
    let a0 = 0, a1 = 0, a2 = 0; // pink noise
    for (let i = 0; i < n + x; i++) { const w = R() * 2 - 1; a0 = .99765 * a0 + w * .099; a1 = .963 * a1 + w * .2965; a2 = .57 * a2 + w * 1.0527; raw[i] = (a0 + a1 + a2 + w * .1848) * .16; }
    for (let i = 0; i < n; i++) d[i] = i < x ? raw[i] * Math.sqrt(i / x) + raw[n + i] * Math.sqrt(1 - i / x) : raw[i]; // joins without a click
    return b;
  }

  // Soft pats: a puff of dull noise that swells in and fades, with a little body under it. Loudness stays even, so nothing
  // jumps out. Each reaches one ear a hair before the other, which places it close around the listener's head.
  makePatter(sec) {
    const { ctx, R } = this, sr = ctx.sampleRate, n = sr * sec | 0, buf = ctx.createBuffer(2, n, sr), L = buf.getChannelData(0), Q = buf.getChannelData(1);
    for (let k = 0; k < sec * 62; k++) {
      const close = R() < .05, at = R() * n | 0, pan = R() * 2 - 1, lag = Math.round(pan * .0006 * sr), l = Math.sqrt(.5 - pan * .32), q = Math.sqrt(.5 + pan * .32);
      const rise = sr * (close ? mix(.004, .007, R()) : mix(.002, .005, R())), fall = sr * (close ? mix(.022, .040, R()) : mix(.008, .022, R())), dull = close ? mix(.09, .17, R()) : mix(.20, .46, R()), v = (close ? .42 : mix(.10, .26, R())) / Math.sqrt(dull * 4), f = close ? mix(150, 260, R()) : mix(260, 620, R()), body = close ? .07 : .025; let a = 0, b = 0;
      for (let i = 0, len = rise + fall * 6 | 0; i < len; i++) {
        a += ((R() * 2 - 1) - a) * dull; b += (a - b) * dull * 2; const e = (i < rise ? .5 - .5 * Math.cos(Math.PI * i / rise) : Math.exp(-(i - rise) / fall)), x = (b + Math.sin(i / sr * f * 6.283) * body * e) * e * v;
        L[(at + i + Math.max(0, lag)) % n] += x * l; Q[(at + i + Math.max(0, -lag)) % n] += x * q;
      }
    }
    return buf;
  }

  // Rain on the lake, after measurements of real drops: a tick as each one lands, then, for about a third of them, a trapped
  // bubble that rings at 3 / radius Hz, dies within a few thousandths of a second and rises about a tenth in pitch.
  // Small bubbles far outnumber big ones (radius to the power -2.9), so the whole is a fine shimmer, not separate notes.
  makeLakeRain(sec) {
    const { ctx, R } = this, sr = ctx.sampleRate, n = sr * sec | 0, buf = ctx.createBuffer(2, n, sr), L = buf.getChannelData(0), Q = buf.getChannelData(1);
    const lo = .45, hi = 2.1, a = lo ** -1.9, b = hi ** -1.9; // bubble radius, mm
    for (let k = 0; k < sec * 420; k++) {
      const at = R() * n | 0, far = R(), v = mix(.10, .03, far) * (.3 + .7 * R() ** 2), pan = mix(.15, .85, R()), l = Math.sqrt(1 - pan), q = Math.sqrt(pan), tick = sr * mix(.0008, .0025, R()), soft = mix(.55, .2, far); let lp = 0;
      for (let i = 0; i < tick * 5; i++) { lp += ((R() * 2 - 1) - lp) * soft; const x = lp * v * 1.5 * Math.exp(-i / tick) * Math.min(1, i / 40), j = (at + i) % n; L[j] += x * l; Q[j] += x * q; }
      if (R() > .34) continue;
      const r = (a + (b - a) * R()) ** (-1 / 1.9), f = 3000 / r, decay = Math.PI * f * (.014 + .00042 * Math.sqrt(f)), w = v * .55 * (r / hi) ** .5, start = at + sr * mix(.002, .012, R()) | 0, len = sr * 5 / decay | 0; let ph = 0;
      for (let i = 0; i < len; i++) { const t = i / sr; ph += f * (1 + .1 * decay * t) / sr * 6.283; const x = Math.sin(ph) * w * Math.exp(-decay * t) * Math.min(1, i / 32), j = (start + i) % n; L[j] += x * l; Q[j] += x * q; }
    }
    return buf;
  }

  // ---- Music ----
  // A plucked string worked out sample by sample, close to a koto.
  string(m) {
    if (this.strings.has(m)) return this.strings.get(m);
    const { ctx, R } = this, sr = ctx.sampleRate, period = sr / hz(m) - .5, N = Math.floor(period), fr = period - N, n = sr * 5 | 0, b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
    const line = new Float32Array(N + 2); let lp = 0, mean = 0;
    for (let i = 0; i < N; i++) { lp += ((R() * 2 - 1) - lp) * .42; line[i] = lp; mean += lp / N; }
    const loss = .5 * 10 ** (-3 / (hz(m) * mix(6.5, 4.6, clamp((m - 45) / 40)))); let peak = 0;
    for (let i = 0; i < n; i++) {
      d[i] = i < N ? line[i] - mean : ((1 - fr) * (d[i - N] + (i - N - 1 < 0 ? 0 : d[i - N - 1])) + fr * ((i - N - 1 < 0 ? 0 : d[i - N - 1]) + (i - N - 2 < 0 ? 0 : d[i - N - 2]))) * loss;
      peak = Math.max(peak, Math.abs(d[i]));
    }
    for (let i = 0; i < n; i++) d[i] = d[i] / peak * Math.min(1, i / 60) * Math.min(1, (n - i) / (sr * .4));
    this.strings.set(m, b); return b;
  }
  pluck(m, t, v, pan = 0) {
    const { ctx } = this, s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter(), p = ctx.createStereoPanner();
    s.buffer = this.string(m); f.type = 'lowpass'; f.frequency.value = 1400 + v * 4200; g.gain.value = v; p.pan.value = pan;
    s.connect(f).connect(g).connect(p).connect(this.music); s.start(t);
  }
  pad(m, t, len, v) {
    const { ctx } = this, g = ctx.createGain(), f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(380, t); f.frequency.linearRampToValueAtTime(900, t + len * .5); f.frequency.linearRampToValueAtTime(380, t + len);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + len * .38); g.gain.setValueAtTime(v, t + len * .55); g.gain.linearRampToValueAtTime(0, t + len);
    for (const c of [-4, 4]) { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = hz(m); o.detune.value = c; o.connect(f); o.start(t); o.stop(t + len + .1); }
    f.connect(g).connect(this.music);
  }
  playBar(t) {
    const { R } = this, c = CHORDS[this.bar % CHORDS.length], len = BAR * BEAT;
    c.pad.forEach(m => this.pad(m, t, len * 1.5, .042));
    this.pluck(c.bass, t + .02, .30, -.1); if (R() < .6) this.pluck(c.bass + 12, t + BEAT * 4, .16, .1);
    if (this.bar && R() > .2) {
      const again = this.motif && R() < .42;
      if (!again) { // a short wandering phrase
        const beats = RHYTHMS[R() * RHYTHMS.length | 0]; let i = 2 + R() * 5 | 0;
        this.motif = beats.map(b => { i += [-2, -1, -1, 1, 1, 2][R() * 6 | 0]; i = Math.max(0, Math.min(TUNE.length - 1, i)); return [b, i]; });
      }
      this.motif.forEach(([b, i], k) => {
        let m = TUNE[i]; if (k === this.motif.length - 1) m = c.home.reduce((a, h) => Math.abs(h - m) < Math.abs(a - m) ? h : a); // come to rest on the chord
        const at = t + b * BEAT + R() * .035, v = mix(.24, .40, R()) * (k ? 1 : 1.1);
        this.pluck(m, at, v, mix(-.35, .35, i / TUNE.length)); if (R() < .16) this.pluck(m - 12, at + .02, v * .45);
      });
    }
    if (this.bar % 6 === 5) [0, 1, 2, 3, 4].forEach(k => this.pluck(TUNE[9 - k], t + len - 1.6 + k * .13 + k * k * .012, .13 + k * .018, .4 - k * .15)); // a falling run closes the cycle
    this.bar++;
  }

  // ---- Small sounds ----
  // A whistle through [time, pitch, loudness] points.
  whistle(t, pts, v, pan, vib = 0) {
    const { ctx } = this, o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1);
    g.gain.setValueAtTime(0, t);
    pts.forEach(([a, f, l], i) => { if (i) { o.frequency.exponentialRampToValueAtTime(f, t + a); g.gain.linearRampToValueAtTime(l * v, t + a); } else { o.frequency.setValueAtTime(f, t); g.gain.linearRampToValueAtTime(l * v, t + .008); } });
    const end = pts[pts.length - 1][0] + .03; g.gain.linearRampToValueAtTime(0, t + end);
    if (vib) { const l = ctx.createOscillator(), d = ctx.createGain(); l.frequency.value = 26; d.gain.value = vib; l.connect(d).connect(o.frequency); l.start(t); l.stop(t + end + .05); }
    o.connect(g).connect(p).connect(this.birds); o.start(t); o.stop(t + end + .05);
  }
  twitter(t, v, pan) { // swallows: a quick run of tiny slides
    const n = 3 + this.R() * 6 | 0; let at = t;
    for (let i = 0; i < n; i++) { const f = mix(3100, 5200, this.R()), up = this.R() < .5 ? 1.25 : .78, d = mix(.03, .08, this.R()); this.whistle(at, [[0, f, .6], [d * .5, f * up, 1], [d, f * mix(.9, 1.1, this.R()), .2]], v * mix(.5, 1, this.R()), pan, this.R() < .25 ? 260 : 0); at += d + mix(.035, .11, this.R()); }
  }
  warbler(t, v, pan) { // Japanese bush warbler: one long note, then a flourish
    const k = mix(.94, 1.06, this.R());
    this.whistle(t, [[0, 1080 * k, .05], [.5, 1090 * k, .5], [1.05, 1095 * k, .9], [1.1, 1095 * k, 0]], v, pan);
    this.whistle(t + 1.2, [[0, 1500 * k, .6], [.07, 2500 * k, 1], [.13, 2300 * k, .2]], v, pan); this.whistle(t + 1.37, [[0, 3000 * k, .7], [.09, 2050 * k, 1], [.12, 2000 * k, .3]], v, pan); this.whistle(t + 1.53, [[0, 1900 * k, .8], [.12, 2350 * k, .9], [.3, 1500 * k, .1]], v, pan);
  }
  drop(t) {
    const { ctx, R } = this, o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner(), f = mix(520, 1050, R()); p.pan.value = mix(-.2, .8, R());
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.9, t + .09); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(mix(.05, .16, R()), t + .006); g.gain.exponentialRampToValueAtTime(.0005, t + .16);
    o.connect(g).connect(p).connect(this.waterBus); o.start(t); o.stop(t + .2);
  }
  // Noise through a filter that slides from f0 to f1, shaped by a list of loudness steps.
  roar(t, len, f0, f1, env, v, pan = 0, type = 'lowpass', q = .3, to = this.thunderBus) {
    const { ctx, R } = this, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner(); src.buffer = this.noise; src.loop = true;
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + len); p.pan.value = pan;
    g.gain.setValueAtTime(0, ctx.currentTime); g.gain.setValueCurveAtTime(Float32Array.from(env, x => x * v), t, len); src.connect(f).connect(g).connect(p).connect(to); src.start(t, R() * 5); src.stop(t + len + .05);
  }
  // Rain, wind and music step back while it thunders.
  // Before the bolt: a low growl that comes in waves and swells towards the strike.
  duck(at, to, hold) { const p = this.bed.gain; p.setTargetAtTime(to, at, .5); p.setTargetAtTime(1, at + hold, 1.6); }
  rumble({ near = true, pan = 0, lead = 2.8 } = {}) {
    const { R } = this, t = this.ctx.currentTime + .02, a = R() * 6, env = (this.duck(t, .3, lead + 4), Array.from({ length: 80 }, (_, i) => { const x = i / 79; return Math.min(1, x * 6) * (.35 + .75 * x * x) * (.62 + .38 * Math.sin(x * 17 + a) * Math.sin(x * 7.3 + a * 2)) * Math.min(1, (1 - x) * 14); }));
    this.roar(t, lead + .15, 260, near ? 760 : 420, env, near ? 1.4 : 1.0, pan * .5); this.roar(t, lead + .15, 260, 480, env.map(x => x * x), near ? 1.8 : 1.0, pan * .5, 'bandpass', .8); // the upper band carries on small speakers
  }
  // With the bolt: a quick tearing crackle, a deep boom, then rolls that wander off over the hills.
  thunder({ near = true, pan = 0, water = false } = {}) {
    const { ctx, R } = this, t = ctx.currentTime + (near ? .03 : .9), v = near ? 1 : .55, fade = (n, at, up, down) => Array.from({ length: n }, (_, i) => { const x = i / (n - 1) - at; return (x < 0 ? Math.exp(-((x / up) ** 2)) : Math.exp(-x / down)) * Math.min(1, i / 2, (n - 1 - i) / 6); });
    if (near) for (let k = 0, at = 0; k < 9; k++) { this.roar(t + at, .28, mix(1500, 2800, R()), 500, fade(40, .06, .04, .18), mix(2.9, 4.0, R()) * (1 - k * .06), pan, 'bandpass', .6, this.strikeBus); at += mix(.015, .06, R()); } // the tear
    this.roar(t + .02, 2.6, near ? 2300 : 420, 190, fade(120, .03, .02, .42), 3.2 * v, pan * .4, 'lowpass', .5, this.strikeBus); // the slam
    for (const [f0, f1, a, d] of [[104, 46, .27, 1.8], [168, 70, .20, 1.3]]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d * .7); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a * v, t + .03); g.gain.setTargetAtTime(0, t + .12, d * .28); o.connect(g).connect(this.strikeBus); o.start(t); o.stop(t + d * 1.6); }
    if (water) { // the lake bursts upwards, then falls back as heavy drops
      this.roar(t + .10, 1.5, 700, 2300, fade(60, .16, .10, .22), 1.5, pan, 'bandpass', .5); this.roar(t + .75, 2.2, 1900, 700, fade(80, .14, .10, .24).map(x => x * mix(.55, 1.25, R())), 1.25, pan, 'bandpass', .5);
    }
    const len = mix(6, 8.5, R()), n = 110, env = new Array(n).fill(0); for (let k = 0; k < 7; k++) { const at = .06 + R() * .7, a = mix(.45, 1, R()) * (1 - at * .85); for (let i = 0; i < n; i++) { const x = i / (n - 1) - at; env[i] += a * (x < 0 ? Math.exp(-((x / .03) ** 2)) : Math.exp(-x / .10)); } }
    this.roar(t + .15, len, 900, 230, env.map((x, i) => Math.min(1.5, x) * Math.min(1, i / 5, (n - 1 - i) / 22)), .56 * v, -pan * .3);
  }
  glint(t) {
    const { ctx, R } = this, m = TUNE[4 + (R() * 6 | 0)] + 12, p = ctx.createStereoPanner(); p.pan.value = mix(-.8, .8, R()); p.connect(this.birds);
    for (const [k, v, d] of [[1, .05, 2.2], [2.76, .014, 1.1]]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz(m) * k; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .01); g.gain.exponentialRampToValueAtTime(.0002, t + d); o.connect(g).connect(p); o.start(t); o.stop(t + d + .05); }
  }
  flutter(t, v, pan) { // wings leaving a branch
    const { ctx } = this, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner(); s.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = .8; p.pan.value = clamp(pan, -1, 1); g.gain.setValueAtTime(0, t);
    for (let i = 0; i < 7; i++) { const a = t + i * .062; g.gain.linearRampToValueAtTime(v * (1 - i / 8), a + .018); g.gain.linearRampToValueAtTime(v * .06, a + .05); } g.gain.linearRampToValueAtTime(0, t + .5);
    s.connect(f).connect(g).connect(p).connect(this.birds); s.start(t, this.R() * 5, .6);
  }

  // Queue anything due in the next moments. Runs on a timer, so music carries on in a background tab.
  schedule(ahead = 2.2) {
    const now = this.ctx.currentTime, to = now + ahead, { R } = this;
    if (this.nextBar < now - 1) this.nextBar = now + .3; // woke from sleep
    while (this.nextBar < to) { this.playBar(this.nextBar); this.nextBar += BAR * BEAT; }
    this.nextDrop = Math.max(this.nextDrop, now); while (this.nextDrop < to) { this.drop(this.nextDrop); if (R() < .35) this.drop(this.nextDrop + mix(.1, .3, R())); this.nextDrop += mix(1.4, 6, R()); }
    // Snowfall glints: single high bells, far off.
    this.nextGlint = Math.max(this.nextGlint, now); while (this.nextGlint < to) { if (this.snow > .5) this.glint(this.nextGlint); this.nextGlint += mix(1.6, 5, R()); }
    this.nextCall = Math.max(this.nextCall, now); while (this.nextCall < to) { if (this.night < .3 && this.rain + this.snow + this.gale < .4) this.warbler(this.nextCall, mix(.05, .10, R()), mix(-.8, .8, R())); this.nextCall += mix(16, 38, R()); }
  }
  // Called each frame with what is happening on screen.
  follow(dt, gust, flock, eye, right, night = 0, rain = 0, snow = 0, gale = 0, storm = 0) {
    { const n = this.ctx.currentTime; this.rain = rain; this.snow = snow; this.gale = gale; this.rainGain.gain.setTargetAtTime(rain * (1 + .30 * storm), n, .8); this.snowGain.gain.setTargetAtTime(snow, n, 1.2); this.waterBus.gain.setTargetAtTime(LEVELS.water * (1 - .7 * snow), n, 6); }
    this.night = night; this.crickets.gain.setTargetAtTime(night * (1 - Math.min(1, Math.max(rain, snow, gale * .7)) * .92), this.ctx.currentTime, 1.2);
    const t = this.ctx.currentTime, g = clamp(gust / (1 + 1.1 * gale));
    this.windGain.gain.setTargetAtTime(.10 + g * g * .95, t, .5); this.windTone.frequency.setTargetAtTime(190 + g * 300, t, .6); this.leafGain.gain.setTargetAtTime(.04 + smooth(.35, 1, g) * .9 * (1 + gale * .6) * (1 - Math.max(snow * .6, rain * .55)), t, .35);
    this.galeGain.gain.setTargetAtTime(gale * (.30 + .75 * g) * (1 - .15 * storm), t, .7); for (const h of this.howl) h.b.frequency.setTargetAtTime(h.f * (.72 + .55 * g), t, .8);
    let pick = null, best = 0, wings = 0;
    for (const b of flock) {
      const dx = b.p.x - eye.x, dy = b.p.y - eye.y, dz = b.p.z - eye.z, d = Math.hypot(dx, dy, dz), pan = (dx * right.x + dy * right.y + dz * right.z) / (d + 1) * .9, loud = 1 / (1 + (d / 13) ** 2);
      if (this.state.get(b.id) === 3 && b.state === 4 && wings++ < 3) this.flutter(t + .02, loud * .8, pan);
      this.state.set(b.id, b.state);
      const w = loud * (b.state === 3 ? 3 : 1) * this.R(); if (w > best) { best = w; pick = { loud, pan }; }
    }
    if (pick && t - this.lastTwitter > .9 && this.R() < dt * .55 * (1 - night) * (1 - Math.min(1, Math.max(rain * .65, snow * .5, gale * .45 + storm * .3)))) { this.lastTwitter = t; this.twitter(t + .02, pick.loud * .26, pick.pan); }
  }
}
