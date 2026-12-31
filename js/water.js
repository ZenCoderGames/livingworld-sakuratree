import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { rng, mix, Batch } from './util.js';
import { SKY_GLSL, foliage } from './sky.js';
import { shoreDist } from './ground.js';
import { TIME } from './wind.js';
import { SKY } from './daylight.js';
import { WAKES } from './pond.js';

const X0 = -20, X1 = 44, Z0 = -48, Z1 = 48;

// Distance to shore, baked so the shader can tint shallows and draw the shoreline.
function shoreMap() {
  const w = 256, h = 384, d = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const v = -shoreDist(mix(X0, X1, (i + .5) / w), mix(Z0, Z1, (j + .5) / h)), k = (j * w + i) * 4;
    d[k] = Math.max(0, Math.min(1, v / 4)) * 255; d[k + 3] = 255;
  }
  const t = new THREE.DataTexture(d, w, h); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

export function makeWater(size) {
  const g = new THREE.Group();
  const shader = {
    name: 'Lake',
    uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tShore: { value: null }, uTime: { value: 0 } },
    vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv4; varying vec3 vW;
      void main(){ vUv4 = textureMatrix*vec4(position,1.); vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform sampler2D tDiffuse, tShore; uniform float uTime; uniform vec3 uAmb; uniform float uRain, uSnow, uWindT, uGale; uniform vec4 uWake[4], uBolt, uHit; varying vec4 vUv4; varying vec3 vW;
      ${SKY_GLSL}
      float h2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
      // Long soft ripples, stretched across the view.
      float wave(vec2 p){ return n2(p*vec2(.8,2.6)+uWindT*vec2(.05,.18))*.6 + n2(p*vec2(1.9,6.1)+4.7-uWindT*vec2(.08,.25))*.3 + n2(p*vec2(4.5,13.)+uWindT*.3)*.1; }
      // Rings from raindrops: each cell drops one at its own moment. xy = slope, z = brightness.
      vec3 rings(vec2 p, float t){ vec3 s = vec3(0.); for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++){
          vec2 id = floor(p)+vec2(i,j); float r = h2(id), n = floor(t+r), a = fract(t+r); vec2 q = p-id-vec2(h2(id+n),h2(id+n+31.))*.8-.1; float d = length(q)+1e-4;
          float w = (d-a*.85)*26.; float b = exp(-w*w*.35)*(1.-a)*(1.-a)*smoothstep(0.,.06,a); s += vec3(q/d*b*sin(w*1.4+1.), b); } return s; }
      float fb2(vec2 p){ mat2 m = mat2(1.6,1.2,-1.2,1.6); float s = n2(p)*.54; p = m*p; s += n2(p)*.29; p = m*p; return s+n2(p)*.17; }
      // Distance to the nearest edge between irregular plates: thin where the ice has cracked.
      float cracks(vec2 p){ vec2 g = floor(p), f = fract(p), mr = vec2(0.); float md = 8.;
        for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++){ vec2 o = vec2(i,j), r = o+vec2(h2(g+o),h2(g+o+57.))-f; float d = dot(r,r); if (d < md) { md = d; mr = r; } }
        md = 8.; for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++){ vec2 o = vec2(i,j), r = o+vec2(h2(g+o),h2(g+o+57.))-f; if (dot(mr-r,mr-r) > 1e-4) md = min(md, dot(.5*(mr+r), normalize(r-mr))); } return md; }
      void main(){
        vec2 p = vW.xz; float e = .05;
        vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
        // Ripples always lie across the line of sight, from whichever side the lake is seen.
        vec2 look = normalize(cameraPosition.xz-p); float turn = smoothstep(.3,.7,look.x*look.x);
        float w0 = mix(wave(p),wave(p.yx+9.),turn), wx = mix(wave(p+vec2(e,0.)),wave((p+vec2(e,0.)).yx+9.),turn)-w0, wz = mix(wave(p+vec2(0.,e)),wave((p+vec2(0.,e)).yx+9.),turn)-w0;
        float calm = mix(.45, 1., n2(p*.23+2.)); 
        // Gusts roughen the lake in moving patches.
        if (uGale > .01) calm *= 1.+uGale*(.25+1.1*smoothstep(.42,.75,n2(p*.13+uWindT*vec2(.22,-.07))));
        vec2 n = vec2(wx, wz)/e*calm;
        // Each swan draws a V behind it.
        float wake = 0.; for (int i = 0; i < 4; i++) { vec4 w = uWake[i]; float sz = length(w.zw); vec2 q = p-w.xy; if (sz < .05 || dot(q,q) > 45.*sz*sz) continue;
          vec2 dn = w.zw/sz, sd = vec2(-dn.y,dn.x); float a = -dot(q,dn)/sz, b = dot(q,sd)/sz, k = abs(b)-(.20+max(a,0.)*.30), fade = smoothstep(-.7,.1,a)*smoothstep(6.,.8,a), v = exp(-k*k*26./(1.+max(a,0.)))*fade, tr = sin(a*7.-uTime*2.)*smoothstep(.12,-.1,k)*fade*step(.2,a);
          n += sd*sign(b)*v*1.5-dn*tr*.35; wake += v*.8+tr*.12; }
        // Lightning hit the lake: a few soft, uneven rings that stay close to the spot and die away as the thrown-up water falls back.
        float swell = 0., foam = 0.; if (uHit.w > .001 && uHit.z < 7.) { vec2 q = p-uHit.xy; float d = length(q)+1e-3;
          if (d < 5.2) { float wob = (n2(p*.8+uHit.xy)-.5)*.7+(n2(p*2.1+7.)-.5)*.22, patchy = .5+.9*smoothstep(.25,.75,n2(p*1.1-uHit.xy+uHit.z*.12)), near = smoothstep(5.,1.6,d);
            for (int i = 0; i < 3; i++) { float fi = float(i), t = uHit.z-fi*.62; if (t < 0.) continue; float x = d+wob-.2-1.25*pow(t,.85), w = x > 0. ? .16+.04*t : .42+.16*t, v = exp(-x*x/(w*w))*uHit.w*(1.-.24*fi)*exp(-t*.48)*smoothstep(0.,.2,t)*near*patchy, k = 9./(1.+.12*t)+fi*1.3; n += q/d*v*cos(x*k)*3.6; swell += v*sin(x*k+.6); } }
          float edge = .4+.8*(1.-exp(-uHit.z*1.8)); foam = uHit.w*smoothstep(edge+.4,edge*.3,d+(fb2(p*2.1+uHit.z*.15)-.5)*1.3)*smoothstep(.36,.64,fb2(p*4.3-uHit.z*.25)+.18*exp(-uHit.z*1.5))*exp(-uHit.z*.75)*smoothstep(0.,.08,uHit.z); }
        // Ice grows out from the banks as snow settles, and leaves a few dark openings in the middle.
        float depth = texture2D(tShore, (p-vec2(${X0}.,${Z0}.))/vec2(${X1 - X0}.,${Z1 - Z0}.)).r*4., ice = 0., rim = 0.;
        if (uSnow > .01) { float reach = uSnow*5.0-depth*.95-(fb2(p*.33+5.)-.5)*5.2-(fb2(p*1.7)-.5)*.9; ice = smoothstep(0.,.16,reach); rim = ice*smoothstep(.55,.05,reach); }
        n *= 1.-ice*.95; n += ice*(vec2(n2(p*1.3),n2(p*1.3+40.))-.5)*.35;
        float drops = 0.; if (uRain > .01 && dist < 46.) { float near = smoothstep(46.,17.,dist)*uRain; vec3 a = rings(p*1.5,uTime*1.1), b = rings(p*2.3+17.,uTime*1.35); n += (a.xy+b.xy)*near*1.5; drops = (a.z+b.z*.8)*near; }
        vec2 uv = vUv4.xy/vUv4.w + vec2(dot(n,vec2(look.y,-look.x)), dot(n,look))*vec2(.012,.030)*min(1., 9./dist+.25);
        vec3 r = texture2D(tDiffuse, uv).rgb;
        float soften = mix(.006,.022,ice); r += texture2D(tDiffuse, uv+vec2(0.,soften)).rgb + texture2D(tDiffuse, uv-vec2(0.,soften)).rgb; r /= 3.;
        float f = mix(.42, .97, pow(1.-max(V.y - n.y*.05,0.), 2.6));
        vec3 body = mix(vec3(.24,.27,.17), vec3(.10,.20,.23), smoothstep(0.,1.6,depth))*uAmb;
        vec3 c = mix(body, r*vec3(.93,.92,.97), f);
        // Painted light streaks on ripple crests.
        float crest = smoothstep(.60,.70,w0)*smoothstep(26.,5.,dist)*(1.-ice);
        c = mix(c, c*1.12+vec3(.05,.045,.05)*uAmb, crest*.65);
        c += (drops*.10+wake*.13*(1.-ice))*(uAmb+.1);
        c *= 1.+max(swell,-1.)*.50; c += max(swell,0.)*.21*(uAmb+.12); c = mix(c, vec3(.90,.95,1.)*(uAmb*.95+.10+uBolt.w*.5), foam*.6);
        if (ice > .001) {
          vec2 q = p+1.5*vec2(n2(p*.5),n2(p*.5+21.))+.35*vec2(n2(p*2.3),n2(p*2.3+9.)); float px = dist*.0016, near = smoothstep(48.,14.,dist);
          float big = cracks(q*.24+3.), fine = cracks(q*.8+11.), vein = smoothstep(.005+px*.24,.0,big)*.6*smoothstep(.28,.6,n2(p*.45+3.))+smoothstep(.008+px*.8,.0,fine)*.28*smoothstep(.45,.7,n2(p*.35+8.));
          float snow = smoothstep(.40,.66,fb2(p*.38+vec2(1.4*n2(p*.2),30.)))*.8+.12*fb2(p*3.);     // powder blown into drifts on the ice
          vec3 sheet = mix(c*.62+vec3(.20,.27,.33)*uAmb, vec3(.80,.86,.95)*uAmb, clamp(snow,0.,1.)*.85);
          sheet = mix(sheet, vec3(.88,.94,1.)*uAmb, vein*near*(1.-snow*.6)*.8);
          sheet = mix(sheet, vec3(.90,.94,1.)*uAmb, rim*.45);
          c = mix(c, sheet, ice);
        }
        if (uBolt.w > .001) { vec2 q = p-uBolt.xz; c += vec3(.42,.52,.85)*uBolt.w*(exp(-dot(q,q)/32.)*.36+exp(-dot(q,q)/6.)*.35)*(.55+.9*smoothstep(.42,.66,w0)); }
        // Broken pale line where water meets land.
        float line = smoothstep(.16,.04,abs(depth-.10-.10*n2(p*2.3+uTime*.1)))*smoothstep(.35,.6,n2(p*3.1));
        c = mix(c, vec3(.98,.90,.88)*uAmb, line*.24*(1.-ice));
        vec3 d = -V; d.y = .015;
        c = mix(c, skyColor(normalize(d)), (1.-exp(-pow(max(dist-9.,0.)*uFogD,1.25)))*.9);
        gl_FragColor = vec4(c,1.);
      }`
  };
  const m = new Reflector(new THREE.PlaneGeometry(X1 - X0 + 30, Z1 - Z0 + 10), { textureWidth: size, textureHeight: size, clipBias: .002, multisample: 2, shader });
  m.material.uniforms.tShore.value = shoreMap();
  m.material.uniforms.uTime = TIME;
  Object.assign(m.material.uniforms, SKY, { uWake: { value: WAKES } });
  g.userData.reflector = m; m.renderOrder = 5;
  m.rotation.x = -Math.PI / 2; m.position.set((X0 + X1) / 2, 0, (Z0 + Z1) / 2);
  g.add(m);

  // Petals drifting in loose rafts.
  const R = rng(41), b = new Batch(), o = new THREE.Object3D(), c = new THREE.Color();
  const geo = new THREE.CircleGeometry(1, 7).scale(1, .72, 1).rotateX(-Math.PI / 2);
  for (let k = 0; k < 95; k++) {
    const cx = mix(-6, 15, R()), cz = mix(-14, 12, R()), n = 3 + R() * R() * 42, sp = mix(.3, 1.5, R());
    for (let i = 0; i < n; i++) {
      const a = R() * 6.28, d = Math.sqrt(R()) * sp, x = cx + Math.cos(a) * d * 1.9, z = cz + Math.sin(a) * d * .6;
      if (shoreDist(x, z) > -.08) continue;
      o.position.set(x, .012, z); o.rotation.set(0, R() * 6.28, 0); o.scale.setScalar(mix(.026, .046, R())); o.updateMatrix();
      b.add(o.matrix, c.set(R() < .5 ? '#f9c3d1' : '#fde2e8'));
    }
  }
  g.add(b.build(geo, foliage({ up: true, glow: .25, wind: 'float', snow: 0 }), { cast: false }));
  return g;
}
