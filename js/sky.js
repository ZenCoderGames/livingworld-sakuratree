import * as THREE from 'three';
import { TIME, addWind, DISSOLVE, SOLID } from './wind.js';
import { SKY } from './daylight.js';

export const SUN = new THREE.Vector3(.62, .50, -.60).normalize();

// One sky colour function drives the dome and the haze, so distance always melts into the sky.
export const SKY_GLSL = `
uniform vec3 uSun, uMoon, uZen, uMid, uHor, uGlow, uDisc; uniform float uGlowA, uNight, uFogD;
vec3 skyColor(vec3 d){
  float h = clamp(d.y, 0., 1.);
  float s = max(dot(d, uSun), 0.), m = max(dot(d, uMoon), 0.);
  vec3 c = mix(uHor, uMid, smoothstep(0.,.32,h));
  c = mix(c, uZen, smoothstep(.25,.95,h));
  vec2 a = normalize(d.xz + 1e-5), b = normalize(uSun.xz);
  float side = max(dot(a,b),0.);
  c = mix(c, uGlow, pow(side,3.)*(1.-smoothstep(0.,.55,h))*uGlowA);
  c += uDisc*(pow(s,7.)*.30 + pow(s,60.)*.45);
  c += uNight*vec3(.30,.42,.72)*(pow(m,14.)*.10 + pow(m,220.)*.30);
  return c;
}`;

// Replace three's fog for every material.
THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG
varying vec3 vFogV;
#endif`;
THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
vFogV = mvPosition.xyz;
#endif`;
THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
varying vec3 vFogV;
uniform vec3 fogColor;
${SKY_GLSL}
#endif`;
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
gl_FragColor.rgb = clamp(gl_FragColor.rgb, 0., 60.); // stray values at card edges would show as black specks in the lake
float fogD = length(vFogV);
vec3 fogDir = (vFogV/fogD)*mat3(viewMatrix);
float fogA = 1.-exp(-pow(max(fogD-9.,0.)*uFogD,1.25));
fogDir.y = max(fogDir.y, .015);
gl_FragColor.rgb = mix(gl_FragColor.rgb, skyColor(normalize(fogDir)), fogA*.96);
#endif`;

export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: TIME, ...SKY }, side: THREE.BackSide, depthWrite: false, toneMapped: false,
    vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec3 vD; uniform float uTime; uniform vec3 uCloud, uCloudLit; uniform float uOver, uWindT, uGale; uniform vec4 uBoltSky; ${SKY_GLSL}
    float h2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
    float fb(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*n2(p); p=p*2.03+3.1; a*=.5; } return s; }
    void main(){
      vec3 d = normalize(vD); vec3 c = skyColor(d);
      vec2 p = d.xz/(max(d.y,0.)+.22) + uWindT*vec2(-.006,.002);
      float w = fb(p*vec2(1.1,2.1)+fb(p*1.6)*1.1);
      float k = smoothstep(.46-.42*uOver,.74-.30*uOver,w)*smoothstep(.03,.2,d.y);
      float shade = mix(1., mix(.80,.50,uGale*step(.5,uOver)*.67)+mix(.32,.80,uGale*step(.5,uOver)*.67)*fb(p*2.3+w), uOver);
      vec3 cl = mix(uCloud, uCloudLit, pow(max(dot(d, uNight > .5 ? uMoon : uSun),0.),2.));
      // Stars and moon sit behind the clouds.
      vec2 g = vec2(atan(d.x,-d.z)*90., asin(clamp(d.y,-1.,1.))*90.), id = floor(g); float r = h2(id);
      vec2 o = fract(g)-.5-(vec2(h2(id+7.),h2(id+13.))-.5)*.7;
      float st = step(.90,r)*smoothstep(.11*fract(r*57.)+.05,0.,length(o))*(.65+.35*sin(uTime*(1.+3.*fract(r*91.))+r*90.));
      c += (1.-uOver)*uNight*st*smoothstep(.02,.3,d.y)*vec3(.85,.92,1.1);
      float md = acos(clamp(dot(d,uMoon),-1.,1.)), disc = smoothstep(.0335,.0315,md);
      vec3 u = normalize(cross(uMoon,vec3(0.,1.,0.))); vec2 mp = vec2(dot(d,u), dot(d,cross(u,uMoon)))*60.;
      c = mix(c, vec3(1.15,1.12,1.0)*(.74+.36*smoothstep(.3,.7,fb(mp*1.1+4.))), disc*uNight*(1.-.8*uOver));
      // Lightning lights the cloud it comes from, from inside, and only there.
      if (uBoltSky.w > .001) { float q = 1.-dot(d,uBoltSky.xyz); cl += vec3(.50,.58,.95)*uBoltSky.w*(exp(-q*60.)*.32+exp(-q*260.)*.36)*(.35+1.3*smoothstep(.35,.75,fb(p*3.1+w*2.))); }
      gl_FragColor = vec4(mix(c, cl*shade, k*mix(mix(.62,.5,uNight),.96,uOver)), 1.);
    }`
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 32), mat);
  m.frustumCulled = false; m.renderOrder = 10; // after everything solid, so only the open sky is worked out
  return m;
}

// Soft lit material for petals, leaves and grass: shading comes from the clump, not from each card.
export function foliage({ map = null, alphaTest = 0, glow = .5, wrap = .55, up = false, vertexColors = false, soft = 0, wind = '', snow = 1 } = {}) {
  const mat = new THREE.MeshLambertMaterial({ map, alphaTest, side: THREE.DoubleSide, vertexColors, alphaToCoverage: !!map });
  mat.userData.wind = wind; mat.userData.snow = snow;
  mat.onBeforeCompile = s => {
    if (wind) addWind(s, wind);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uKey;${up ? '' : 'attribute vec3 aN;'}`)
      .replace('#include <defaultnormal_vertex>', `vec3 transformedNormal = mat3(viewMatrix)*normalize(${up ? 'vec3(0.,1.,0.)' : 'aN'} + uKey*${wrap.toFixed(2)});`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uKey, uKeyCol, uAmb;${wind === 'leaf' ? 'varying float vOpen;' + SOLID.glsl : ''}`)
      // Undo the dark fringe that filtering leaves where a card's picture meets its clear area.
      .replace('#include <map_fragment>', '#include <map_fragment>\n#ifdef USE_MAP\ndiffuseColor.rgb = min(diffuseColor.rgb/max(sampledDiffuseColor.a,.05), vec3(1.));\n#endif')
      .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n' + (wind === 'leaf' ? DISSOLVE : ''))
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <opaque_fragment>', `
        ${map ? `vec3 fn = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        if (abs(dot(fn, normalize(vViewPosition))) < .22) discard; // hide cards seen edge-on` : ''}
        outgoingLight = mix(outgoingLight, diffuseColor.rgb*vec3(.98,.90,.95)*uAmb, ${soft.toFixed(2)});
        float bl = pow(max(dot(-normalize(vViewPosition), mat3(viewMatrix)*uKey),0.),3.);
        outgoingLight += diffuseColor.rgb*uKeyCol*bl*${glow.toFixed(2)};
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => ['foliage', glow, wrap, up, soft, wind, !!map].join();
  return mat;
}

// Shadows need the same motion as the thing that casts them.
export function windShadow(mesh, wind, map = null, alphaTest = 0) {
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest, side: THREE.DoubleSide });
  d.onBeforeCompile = s => addWind(s, wind);
  d.customProgramCacheKey = () => 'shadow' + wind;
  mesh.customDepthMaterial = d;
  return mesh;
}
