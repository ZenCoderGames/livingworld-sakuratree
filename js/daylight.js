import * as THREE from 'three';
import { clamp, mix, smooth } from './util.js';
import { WIND } from './wind.js';

const v3 = () => ({ value: new THREE.Vector3() }), f = (value = 0) => ({ value });
// Shared by every material: change these once and the whole scene follows.
export const SKY = {
  uSun: v3(), uMoon: v3(), uKey: v3(), uKeyCol: v3(), uZen: v3(), uMid: v3(), uHor: v3(), uGlow: v3(), uGlowA: f(), uDisc: v3(),
  uCloud: v3(), uCloudLit: v3(), uAmb: v3(), uNight: f(), uFogD: f(.0105),
  uOver: f(), uRain: f(), uFall: f(), uWet: f(), uSnow: f(), // weather: overcast, falling rain and snow, wet ground, settled snow
  uBolt: { value: new THREE.Vector4() }, uBoltHi: v3(), uHit: { value: new THREE.Vector4(0, 0, 99, 0) }, /* a strike on the lake: x, z, seconds since, strength */ uBoltSky: { value: new THREE.Vector4(0, 1, 0, 0) }, // lightning: where it lands and how bright, and where it leaves the cloud
  uWindT: WIND.t, uGale: WIND.gale,
};

// Colours through the day, keyed by hour (linear light). The 8.6 row is the approved morning look.
const row = (h, zen, mid, hor, glow, glowA, disc, cloud, cloudLit, light, lightI, hemi, ground, hemiI, amb, frontI, fog) => ({ h, zen, mid, hor, glow, glowA, disc, cloud, cloudLit, light, lightI, hemi, ground, hemiI, amb, frontI, fog });
const N = [[.012, .022, .070], [.030, .050, .125], [.070, .095, .185], [.07, .10, .19], 0, [0, 0, 0], [.045, .062, .13], [.10, .13, .24], [.42, .56, 1], 1.15, [.32, .44, .92], [.13, .14, .26], .55, [.17, .20, .36], .10, .0115];
const DAY = [
  row(0, ...N), row(4.4, ...N),
  row(5.6, [.13, .19, .42], [.40, .36, .54], [.90, .52, .48], [1.05, .50, .34], .8, [.7, .30, .14], [.62, .44, .55], [1.05, .62, .52], [1, .55, .38], 1.6, [.58, .58, .92], [.22, .17, .16], 1.15, [.62, .58, .72], .35, .0165),
  row(7, [.28, .42, .68], [.56, .55, .72], [.97, .66, .58], [1.08, .72, .48], .8, [1, .62, .34], [.92, .70, .72], [1.12, .88, .74], [1, .63, .36], 2.9, [.68, .66, .92], [.25, .19, .13], 1.55, [.90, .86, .92], .5, .0135),
  row(8.6, [.36, .52, .76], [.62, .66, .80], [.93, .70, .66], [1.04, .80, .58], .75, [1, .72, .44], [.98, .80, .80], [1.12, .98, .86], [1, .694, .434], 3.3, [.716, .687, .905], [.262, .195, .122], 1.75, [1, 1, 1], .55, .0105),
  row(12.4, [.17, .40, .78], [.40, .62, .88], [.76, .84, .92], [1, .95, .84], .3, [.55, .50, .40], [.95, .96, 1], [1.08, 1.06, 1.02], [1, .90, .74], 3.5, [.66, .76, .98], [.27, .25, .16], 1.95, [1.04, 1.05, 1.06], .55, .0080),
  row(16, [.22, .40, .70], [.52, .62, .78], [.92, .78, .66], [1.06, .82, .54], .7, [1, .74, .42], [.98, .88, .82], [1.12, .98, .82], [1, .72, .44], 3.3, [.70, .70, .90], [.27, .21, .13], 1.75, [1, .98, .95], .5, .0095),
  row(18, [.20, .25, .50], [.68, .42, .50], [1.10, .54, .32], [1.22, .56, .24], .95, [1.1, .42, .14], [.86, .46, .50], [1.22, .64, .40], [1, .45, .20], 3.1, [.62, .52, .80], [.28, .16, .12], 1.35, [.92, .74, .76], .45, .0115),
  row(19, [.07, .09, .25], [.28, .19, .40], [.72, .32, .38], [.85, .34, .30], .7, [.3, .08, .04], [.34, .22, .40], [.72, .34, .40], [.75, .42, .55], 1.0, [.44, .42, .84], [.18, .13, .18], .95, [.48, .42, .60], .3, .0125),
  row(20.2, ...N), row(24, ...N),
];
const lerpTo = (out, a, b, k) => out.set(mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k));
const RAD = Math.PI / 180, aim = (out, el, az) => out.set(Math.sin(az * RAD) * Math.cos(el * RAD), Math.sin(el * RAD), -Math.cos(az * RAD) * Math.cos(el * RAD));
const AZ = [[5, 64], [8.6, 45.9], [12.4, 8], [16, -16], [19.2, -30]]; // the sun stays behind the tree, so petals glow all day

export function clockText(h) {
  const m = Math.round(((h % 24) + 24) % 24 * 60) % 1440, a = m / 60 | 0;
  return `${a % 12 || 12}:${String(m % 60).padStart(2, '0')} ${a < 12 ? 'am' : 'pm'}`;
}

export class Daylight {
  constructor(lights, scene) { this.white = new THREE.Color(.62, .68, .76); this.lights = lights; this.scene = scene; this.tmp = new THREE.Vector3(); this.rain = this.snow = this.storm = this.gale = 0; }
  set(hour) {
    const h = this.hour = ((hour % 24) + 24) % 24; let i = 1; while (DAY[i].h < h) i++;
    const a = DAY[i - 1], b = DAY[i], k = smooth(a.h, b.h, h) * .5 + (h - a.h) / (b.h - a.h) * .5, { key, front, hemi } = this.lights, t = this.tmp;
    for (const [u, c] of [['uZen', 'zen'], ['uMid', 'mid'], ['uHor', 'hor'], ['uGlow', 'glow'], ['uDisc', 'disc'], ['uCloud', 'cloud'], ['uCloudLit', 'cloudLit'], ['uAmb', 'amb']]) lerpTo(SKY[u].value, a[c], b[c], k);
    SKY.uGlowA.value = mix(a.glowA, b.glowA, k); SKY.uFogD.value = this.scene.fog.density = mix(a.fog, b.fog, k);
    // Overcast skies lose their colour and pull the haze closer.
    const over = SKY.uOver.value = Math.max(this.rain * .85, this.snow * .75, this.storm, this.gale * .12), grey = (u, dim) => { const c = SKY[u].value, l = (c.x * .25 + c.y * .6 + c.z * .15) * dim; c.lerp(t.set(l * .95, l * .99, l * 1.07), over * .85); };
    grey('uZen', 1.25); grey('uMid', .92); grey('uHor', .86); grey('uGlow', .82); grey('uCloud', .80); grey('uCloudLit', .84); grey('uAmb', .92);
    const dark = 1 - this.storm * .52; // storm light. Lightning never changes the light of the whole scene, only the spot around the bolt.
    for (const u of ['uZen', 'uMid', 'uHor', 'uGlow', 'uCloud', 'uCloudLit', 'uAmb']) SKY[u].value.multiplyScalar(dark);
    SKY.uDisc.value.multiplyScalar(1 - over * .93); SKY.uFogD.value = this.scene.fog.density *= 1 + over * .75;
    // Sun: up from 5:18 to 18:54, passing the approved spot at 8:36.
    const el = 44.5 * Math.sin(Math.PI * (h - 5.3) / 13.6), j = AZ.findIndex(r => h < r[0]), az = j < 0 ? AZ[AZ.length - 1][1] : j === 0 ? AZ[0][1] : mix(AZ[j - 1][1], AZ[j][1], (h - AZ[j - 1][0]) / (AZ[j][0] - AZ[j - 1][0]));
    aim(SKY.uSun.value, h < 4 || h > 20.5 ? -30 : el, az);
    const m = clamp(((h < 12 ? h + 24 : h) - 19) / 10.4); aim(SKY.uMoon.value, 9 + 9 * Math.sin(Math.PI * m), mix(17, 6, m));
    this.night = SKY.uNight.value = h < 12 ? 1 - smooth(4.4, 5.8, h) : smooth(18.8, 20.2, h);
    const sunUp = smooth(-1.5, 7, el) * (h > 4 && h < 20.5 ? 1 : 0), moonUp = this.night * smooth(0, .5, this.night) * smooth(-1.5, -8, el), useSun = sunUp > 0;
    const dir = useSun ? SKY.uSun.value : SKY.uMoon.value, power = useSun ? mix(.25, 1, sunUp) * smooth(0, .3, sunUp) : moonUp; // each fades to nothing before the other takes over
    SKY.uKey.value.copy(dir); lerpTo(t, a.light, b.light, k);
    key.color.setRGB(t.x, t.y, t.z); key.intensity = mix(a.lightI, b.lightI, k) * power * (1 - over * .68); key.color.lerp(this.white, over * .7); key.position.copy(dir).setY(Math.max(dir.y, .13)).normalize().multiplyScalar(40);
    // Light shining through petals. Matches (1, .80, .66) at the approved morning.
    SKY.uKeyCol.value.set(t.x, t.y * 1.153, t.z * 1.52).multiplyScalar(key.intensity / 3.3);
    front.intensity = mix(a.frontI, b.frontI, k); hemi.intensity = mix(a.hemiI, b.hemiI, k) * (1 + over * .22) * dark;
    lerpTo(t, a.hemi, b.hemi, k); hemi.color.setRGB(t.x, t.y, t.z); lerpTo(t, a.ground, b.ground, k); hemi.groundColor.setRGB(t.x, t.y, t.z);
  }
}

const SNOW_NOISE = `
float snowH(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float snowN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(snowH(i),snowH(i+vec2(1,0)),f.x),mix(snowH(i+vec2(0,1)),snowH(i+vec2(1,1)),f.x),f.y); }
float snowFb(vec2 p){ mat2 m = mat2(1.6,1.2,-1.2,1.6); float s = snowN(p)*.54; p = m*p; s += snowN(p)*.29; p = m*p; return s+snowN(p)*.17; }`;

// Give a finished material the shared daylight values. Call after its own onBeforeCompile is set.
export function useSky(mat) {
  if (mat.userData.sky || !mat.isMaterial || mat.isShaderMaterial) return; mat.userData.sky = true;
  const own = Object.hasOwn(mat, 'onBeforeCompile') ? mat.onBeforeCompile : null, key = Object.hasOwn(mat, 'customProgramCacheKey') ? mat.customProgramCacheKey : null;
  if (own && !key) console.error('material needs a cache key', mat);
  const strike = `if (uBolt.w > .001) { // lightning close by: one light high on the bolt, one where it lands
      vec3 A = uBoltHi-wp, B = uBolt.xyz+vec3(0.,1.5,0.)-wp, nw = normal*mat3(viewMatrix); float a = length(A), b = length(B), wa = clamp(1.-pow(a/24.,4.),0.,1.), wb = clamp(1.-pow(b/17.,4.),0.,1.);
      outgoingLight += diffuseColor.rgb*uBolt.w*(vec3(.49,.59,1.)*14.*wa*wa*pow(max(a,1.),-1.5)*max(dot(nw,A/a),0.)+vec3(.62,.72,1.)*7.6*wb*wb*pow(max(b,.6),-1.6)*max(dot(nw,B/b),0.)); }\n`;
  const settle = (mat.userData.snow ?? 1).toFixed(2);
  mat.onBeforeCompile = (s, r) => {
    own?.call(mat, s, r); Object.assign(s.uniforms, SKY);
    // Snow settles on whatever faces up, in drifts; rain darkens and glosses.
    const weather = `
      vec3 wp = cameraPosition + vFogV*mat3(viewMatrix); float upward = dot(normal, mat3(viewMatrix)*vec3(0.,1.,0.));
      diffuseColor.rgb *= 1.-.30*uWet*${settle};
      if (uSnow > .001) {
        // Uneven cover: broad patches bent by slower noise, broken up by small clumps and a powdery grain.
        vec2 sp = wp.xz+wp.y*vec2(.6,.4); float broad = snowFb(sp*.42+2.2*vec2(snowN(sp*.21+3.), snowN(sp*.21+17.))), clump = snowFb(sp*2.1+9.), grain = snowN(sp*17.)*.6+snowN(sp*41.)*.4;
        float drift = (broad-.5)*1.1+(clump-.5)*.6+(grain-.5)*.28;
        float cover = smoothstep(1.16-uSnow*1.12, 1.40-uSnow*1.10, upward+drift*.62*(1.-uSnow*.35))*smoothstep(0.,.12,uSnow)*${settle};
        vec3 white = mix(vec3(.76,.81,.92), vec3(.90,.93,.98), smoothstep(.25,.75,broad*.6+clump*.4))*(.70+.40*uOver); // held back in full sun, so it never burns out
        diffuseColor.rgb = mix(diffuseColor.rgb, white, cover);
      }`;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWet, uSnow, uOver; uniform vec4 uBolt; uniform vec3 uBoltHi;' + SNOW_NOISE)
      .replace('#include <lights_lambert_fragment>', weather + '\n#include <lights_lambert_fragment>')
      .replace('#include <lights_physical_fragment>', weather + '\nroughnessFactor = mix(roughnessFactor, .38, uWet*.75);\n#include <lights_physical_fragment>');
    if (s.fragmentShader.includes('vec3 wp =')) s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', strike + '#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'sky' + settle + (key ? key.call(mat) : '');
}
