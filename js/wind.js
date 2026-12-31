// One breeze moves everything. The JavaScript and GLSL versions of treeSway must stay
// identical, so that anything placed on a branch by script (a perched bird) stays on it.
export const TIME = { value: 0 };
// How hard it blows (0 calm, 1 windy, 1.5 storm) and a clock that runs faster as it picks up, so motion never jumps.
export const WIND = { t: { value: 0 }, gale: { value: 0 } };
export const EYE = { value: null }; // viewer position, set by main.js
const { sin, max, min, hypot } = Math;

export function gust(x, z, t) {
  const a = sin(x * .16 + z * .11 + t * .62), b = sin(x * .07 - z * .13 + t * .27 + 1.7);
  return (.5 + .32 * a + .18 * b * a + .16 * b) * (1 + 1.1 * WIND.gale.value);
}
// Offset of a point on the main tree, in world units. x, y, z is its rest position.
export function treeSway(x, y, z, t, out) {
  const f = min(max((hypot(x - .1, y - 2.4, z) - .8) / 6.5, 0), 1.2), k = f * f * .62 + f * .1, g = gust(x, z, t);
  const s = k * (g * .34 + .10 * sin(t * 1.35 + x * .5 + z * .4));
  return out.set(-s, k * .11 * sin(t * 1.1 + x * .45 - z * .35), s * .35 + k * .05 * sin(t * .9 + y * .6));
}

export const WIND_GLSL = `
uniform float uWindT, uGale;
uniform vec3 uEye;
float gust(vec2 p, float t){
  float a = sin(p.x*.16+p.y*.11+t*.62), b = sin(p.x*.07-p.y*.13+t*.27+1.7);
  return (.5+.32*a+.18*b*a+.16*b)*(1.+1.1*uGale);
}
vec3 treeSway(vec3 p, float t){
  float f = clamp((distance(p, vec3(.1,2.4,0.))-.8)/6.5, 0., 1.2), k = f*f*.62+f*.1, g = gust(p.xz,t);
  float s = k*(g*.34+.10*sin(t*1.35+p.x*.5+p.z*.4));
  return vec3(-s, k*.11*sin(t*1.1+p.x*.45-p.z*.35), s*.35+k*.05*sin(t*.9+p.y*.6));
}`;

// Each kind reads w (rest position in the world), c (instance centre) and writes off (world offset).
const KIND = {
  wood: 'off = treeSway(w, uWindT);',
  // Whole cards ride the branch, then flutter a little on their own.
  blossom: `off = treeSway(c, uWindT);
    transformed.z += sin(uWindT*2.3+dot(c,vec3(5.1,3.7,4.3))+position.x*3.)*(.05+.09*gust(c.xz,uWindT))*length(position.xy);`,
  // Background trees dissolve when they come between the viewer and the tree.
  // aRoot is where the plant stands, so a tree fades as a whole.
  leaf: `vOpen = length(aRoot) < 12. ? 1. : clearing(aRoot);
    float gl = gust(c.xz, uWindT);
    off = vec3(-1.,.0,.35)*(gl*.09+.035*sin(uWindT*1.5+c.x*1.3+c.y*1.1))*smoothstep(0.,3.,c.y);
    transformed.z += sin(uWindT*2.1+dot(c,vec3(3.1,2.7,3.3)))*.07*length(position.xy);`,
  // Snow buries grass unevenly: some patches vanish, in others the tips still show.
  blade: `if (uSnow > .001) { vec2 b1 = c.xz*.55, b2 = c.xz*.23; float bury = .5+.3*sin(b1.x*1.9+3.*sin(b2.y*2.3)+c.z*.31)*sin(b1.y*1.7+2.6*sin(b2.x*2.9))+.45*(fract(sin(dot(c.xz,vec2(12.98,78.23)))*43758.5)-.5); transformed *= 1.-uSnow*clamp(.16+.80*bury,0.,.97); }
    transformed *= .72+.28*smoothstep(3.,13.,distance(c,uEye)); // no giant blades at the lens
    float h = w.y-c.y, gb = gust(c.xz*1.6, uWindT*1.25);
    float b = gb*.75+.22*sin(uWindT*2.4+c.x*2.1+c.z*1.7)+.07*sin(uWindT*5.3+c.x*9.);
    b = min(b, 1.45);
    off = vec3(-b, -b*b*.35, b*.35)*min(h*h*2.6, h*.75);`,
  float: 'off = (1.-uSnow)*vec3(sin(uWindT*.13+c.x*.7+c.z*.3)*.22, .004*sin(uWindT*1.4+c.x*3.), sin(uWindT*.10+c.z*.9)*.10);',
  fall: `float id = fract(sin(dot(c.xz,vec2(12.98,78.23)))*43758.5), t = uWindT*(.75+.5*id);
    vec3 q = c; q.y = mod(c.y-t*.42, 7.2)+.02;
    q.x = mod(c.x+10.-t*.55+sin(t*1.1+id*40.)*.45, 22.)-10.;
    q.z = c.z+sin(t*.8+id*70.)*.5;
    float spin = t*(1.2+id)+id*30., cs = cos(spin), sn = sin(spin);
    transformed.yz = mat2(cs,sn,-sn,cs)*transformed.yz;
    transformed *= smoothstep(0.,.5,q.y)*smoothstep(7.2,6.4,q.y)*smoothstep(-10.,-8.5,q.x)*smoothstep(12.,10.5,q.x)*smoothstep(2.5,5.,distance(q,uEye)); // none right at the lens
    off = q-c;`,
};

// 0 where a background tree would block the view of the main tree, 1 where it stands clear.
export const CLEARING = `
float clearing(vec2 root){ vec2 ray = vec2(.9,0.)-uEye.xz, base = root-uEye.xz; return smoothstep(4.4,7.2,distance(base, ray*clamp(dot(base,ray)/dot(ray,ray),0.,.75)))*smoothstep(5.5,9.5,length(base)); }`;
// The same sum in JavaScript, for the birds sitting on those trees. Keep the two identical.
export function clearing([x, z], eye) {
  const rx = .9 - eye.x, rz = -eye.z, bx = x - eye.x, bz = z - eye.z, s = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const k = Math.min(.75, Math.max(0, (bx * rx + bz * rz) / (rx * rx + rz * rz)));
  return s(4.4, 7.2, Math.hypot(bx - rx * k, bz - rz * k)) * s(5.5, 9.5, Math.hypot(bx, bz));
}
// Fades through the edge-smoothing samples, so a half-faded tree is an even veil. A touch of noise hides the steps.
// Without those samples (uVeil 0, the lighter quality levels) it thins out pixel by pixel instead.
export const SOLID = { uVeil: { value: 1 }, glsl: '\nuniform float uVeil;' };
export const DISSOLVE = `if (vOpen < .999) { float grain = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715)))); if (uVeil < .5 && vOpen < grain*.96+.02) discard; diffuseColor.a *= mix(1., clamp(vOpen*1.25-.125+(grain-.5)*.25, 0., 1.), uVeil); if (diffuseColor.a < .02) discard; }`;

export function addWind(shader, kind) {
  shader.uniforms.uWindT = WIND.t; shader.uniforms.uGale = WIND.gale;
  shader.uniforms.uEye = EYE; shader.uniforms.uVeil = SOLID.uVeil;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${WIND_GLSL}${kind === 'blade' || kind === 'float' ? 'uniform float uSnow;' : ''}${kind === 'leaf' ? 'attribute vec2 aRoot; varying float vOpen;' + CLEARING : ''}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
    {
      mat4 W = modelMatrix;
      #ifdef USE_INSTANCING
        W = W*instanceMatrix;
      #endif
      vec3 w = (W*vec4(position,1.)).xyz, c = W[3].xyz, off = vec3(0.);
      ${KIND[kind]}
      mat3 M = mat3(W);
      transformed += (off*M)/vec3(dot(M[0],M[0]),dot(M[1],M[1]),dot(M[2],M[2]));
    }`);
}
