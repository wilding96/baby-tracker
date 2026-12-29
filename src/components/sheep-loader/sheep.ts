"use client";

/**
 * Sheep loader - the engine.
 *
 * A loading bar that fills with sheep. Each sixth of the progress is a sheep
 * hopping the fence into the bar. At 99% the last one doesn't fit, so it waits
 * outside until you reach 100, takes a run-up and butts its way in. Go back to
 * a lower number and they all burst out again.
 *
 * No dependencies: one WebGL2 canvas, drawn over whatever page it sits on.
 * React users want SheepLoader.tsx; everyone else can call
 * createFlock(element, options) directly.
 *
 * MIT licensed. Made by Rohan Gotwal - https://x.com/rohangotwal
 */

export interface FlockOptions {
  /** Moonlight instead of sun, for dark pages. */
  dark?: boolean;
  /** Skip the running about, e.g. for prefers-reduced-motion. */
  still?: boolean;
  /** Called once the last sheep has squeezed in, a moment after 100. */
  onDone?: () => void;
}

export interface Flock {
  /** Progress, 0 to 100. A lower number than before empties the bar. */
  set(value: number): void;
  /** Sun (false) or moonlight (true). */
  setDark(dark: boolean): void;
  /** Stop, and remove the canvas. */
  destroy(): void;
}

/* -------------------------------------------------------------------------- */
/*  Maths                                                                     */
/* -------------------------------------------------------------------------- */

type Vec3 = [number, number, number];
type Quat = [number, number, number, number];

const TAU = Math.PI * 2;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const rand = (a = 0, b = 1) => a + (b - a) * Math.random();
/** 0 before a, 1 after b, eased between. */
const smooth = (x: number, a = 0, b = 1) => {
  const u = clamp((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};
/** Up at a, down again by b. */
const pulse = (x: number, a: number, b: number, ease = 0.12) => smooth(x, a, a + ease) * (1 - smooth(x, b - ease, b));

const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qaxis = (x: number, y: number, z: number, angle: number): Quat => {
  const s = Math.sin(angle / 2) / (Math.hypot(x, y, z) || 1);
  return [x * s, y * s, z * s, Math.cos(angle / 2)];
};
const rotate = ([x, y, z, w]: Quat, v: Vec3): Vec3 => {
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + y * tz - z * ty,
    v[1] + w * ty + z * tx - x * tz,
    v[2] + w * tz + x * ty - y * tx,
  ];
};
const normalize = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/* -------------------------------------------------------------------------- */
/*  The scene. x runs along the bar, y away from you, z up.                   */
/* -------------------------------------------------------------------------- */

/** Half the bar's length and half its width. */
const LONG = 3.3;
const ROUND = 0.56;
/** The grass sits a little below the page. */
const FLOOR = -0.2;

/** What the element covers, in scene units, and how far the canvas reaches past it. */
const BOX = { left: -LONG, right: 6.3, top: 1.5, bottom: -1.35 };
const VIEW = { left: BOX.left - 1.2, right: BOX.right, top: BOX.top + 1.6, bottom: BOX.bottom };
/** Shape of the element: width over height. */
export const ASPECT = (BOX.right - BOX.left) / (BOX.top - BOX.bottom);
/** Where the bar ends and where the text under it starts, as shares of the element. */
export const BAR_WIDTH = (2 * LONG) / (BOX.right - BOX.left);
export const TEXT_TOP = (BOX.top + 0.66) / (BOX.top - BOX.bottom);

/** The camera looks down at the page from in front. */
const EYE = 20;
const TILT = (43 * Math.PI) / 180;
const [SIN, COS] = [Math.sin(TILT), Math.cos(TILT)];

/** The fence they jump, just past the end of the bar. */
const FENCE = { x: 3.73, y: -0.02, turn: 0.42, half: 0.53, high: 0.5 };

/** Lights: a soft sun from the upper left and an open sky, a few samples each. */
const SUN = normalize([-0.62, 0.18, 0.92]);
const basis = (d: Vec3): [Vec3, Vec3, Vec3] => {
  const r = normalize(cross([0.02, 1, 0.01], d));
  return [r, cross(d, r), d];
};
const SUNS = 4;
const SKIES = 5;
const LIGHTS: [Vec3, Vec3, Vec3][] = [];
for (let i = 0; i < SUNS; i++) {
  const [r, u] = basis(SUN);
  const a = i * 2.4;
  const k = 0.14 * Math.sqrt((i + 0.5) / SUNS);
  LIGHTS.push(
    basis(normalize([0, 1, 2].map((j) => SUN[j]! + (r[j]! * Math.cos(a) + u[j]! * Math.sin(a)) * k) as Vec3)),
  );
}
for (let i = 0; i < SKIES; i++) {
  const r = Math.sqrt(((i + 0.5) / SKIES) * 0.88);
  const a = i * 2.4 + 0.8;
  LIGHTS.push(basis([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]));
}
/** Each light's shadow map is a tile of one texture, covering this much. */
const TILES = 3;
const REACH = { x: 5.8, y: 3.2, z: 8 };
const MIDDLE: Vec3 = [1.1, 0, 0.5];

/* -------------------------------------------------------------------------- */
/*  Shaders                                                                   */
/* -------------------------------------------------------------------------- */

const f = (x: number) => x.toFixed(5);
const v3 = (v: Vec3) => `vec3(${v.map(f).join(",")})`;

const SHARED = /* glsl */ `
precision highp float;
precision highp sampler2DShadow;
precision highp sampler3D;
uniform bool uCasting;
const vec3 MIDDLE = ${v3(MIDDLE)};
`;

const CAMERA = /* glsl */ `
${SHARED}
uniform mat3 uLight;
vec4 camera(vec3 p) {
  if (uCasting) {
    p -= MIDDLE;
    return vec4(dot(p, uLight[0]) / ${f(REACH.x)}, dot(p, uLight[1]) / ${f(REACH.y)}, -dot(p, uLight[2]) / ${f(REACH.z)}, 1.);
  }
  vec3 q = vec3(p.x, p.y * ${f(SIN)} + p.z * ${f(COS)}, p.z * ${f(SIN)} - p.y * ${f(COS)});
  float w = ${f(EYE)} - q.z;
  vec2 c = (q.xy * ${f(EYE)} / w - vec2(${f((VIEW.left + VIEW.right) / 2)}, ${f((VIEW.top + VIEW.bottom) / 2)}))
    / vec2(${f((VIEW.right - VIEW.left) / 2)}, ${f((VIEW.top - VIEW.bottom) / 2)});
  return vec4(c * w, w * 2. - 30., w);
}
vec3 spin(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
`;

const SHADOWS = /* glsl */ `
uniform sampler2DShadow uShadows;
uniform mat3 uLights[${SUNS + SKIES}];  // samples of the sun, then of the sky
const vec2 REACH = vec2(${f(REACH.x)}, ${f(REACH.y)});

/** How much of light i reaches p, on a surface facing n. */
float visible(int i, vec3 p, vec3 n, float soften, int looks, float turn) {
  mat3 l = uLights[i];
  p -= MIDDLE;
  vec3 c = vec3(dot(p, l[0]) / REACH.x, dot(p, l[1]) / REACH.y, -dot(p, l[2]) / ${f(REACH.z)}) * .5 + .5;
  if (max(abs(c.x - .5), abs(c.y - .5)) > .49) return 1.;
  vec2 tile = vec2(i % ${TILES}, i / ${TILES});
  // looking to the side on a sloping surface, expect it nearer or further away
  vec2 slope = clamp(vec2(dot(n, l[0]), dot(n, l[1])) / max(dot(n, l[2]), .2), -3., 3.) * REACH / ${f(REACH.z)};
  // a few looks round the spot
  float s = 0.;
  turn = 6.2832 * fract(turn + float(i) * .618);
  for (int k = 0; k < looks; k++) {
    float a = turn + float(k) * 2.4;
    vec2 o = vec2(cos(a), sin(a)) * sqrt((float(k) + .5) / float(looks)) * soften * .5 / REACH;
    s += texture(uShadows, vec3((tile + clamp(c.xy + o, .003, .997)) / ${f(TILES)}, c.z + dot(o, slope) - .0016));
  }
  return s / float(looks);
}
/** Sun in x, sky in y, the sky weighed by how squarely it lands on n. */
vec2 light(vec3 p, vec3 n, float soften, float haze, int looks, int around, float turn) {
  float a = 0., b = 0.;
  for (int i = 0; i < ${SUNS}; i++) a += visible(i, p, n, soften, looks, turn);
  for (int i = ${SUNS}; i < ${SUNS + SKIES}; i++) b += visible(i, p, n, haze, around, turn) * max(dot(n, uLights[i][2]), 0.) / uLights[i][2].z;
  return vec2(a / ${SUNS}., b / ${SKIES}.);
}
`;

const LIGHTING = /* glsl */ `
${SHARED}
${SHADOWS}
uniform vec2 uScreen;
uniform float uNight;
const vec3 SUN = ${v3(SUN)}, VIEW = vec3(0., ${f(-COS)}, ${f(SIN)});

vec3 sunColor() { return mix(vec3(1., .940, .850), vec3(.150, .200, .330), uNight); }
vec3 skyColor() { return mix(vec3(.970, .975, .985), vec3(.105, .130, .215), uNight); }
/** Turns the looks differently at every pixel, so no edge shows. */
float shuffle() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); }
float shine(vec3 n, float rough) {
  vec3 h = normalize(SUN + VIEW);
  float a2 = pow(rough, 4.), nh = max(dot(n, h), 0.), nl = max(dot(n, SUN), 0.), nv = max(dot(n, VIEW), .05);
  float d = nh * nh * (a2 - 1.) + 1., k = (rough + 1.) * (rough + 1.) / 8.;
  float f = .04 + .96 * pow(clamp(1. - dot(h, VIEW), 0., 1.), 5.);
  return a2 / (3.14159 * d * d) * f / (4. * (nl * (1. - k) + k) * (nv * (1. - k) + k)) * nl;
}
/** Linear light to screen colour, rolling off the brightest parts. */
vec3 develop(vec3 c) {
  c *= 1.10;
  float p = max(c.r, max(c.g, c.b));
  if (p > .8) {
    float n = 1. - .04 / (p - .6);
    c = mix(c * n / p, vec3(n), 1. - 1. / (.1 * (p - n) + 1.));
  }
  return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c));
}
/** Everything fades out before the edge of the canvas, so nobody is cut in half. */
float edges() {
  vec2 e = gl_FragCoord.xy / uScreen;
  return smoothstep(0., .05, e.x) * smoothstep(1., .93, e.x) * smoothstep(0., .07, e.y) * smoothstep(1., .9, e.y);
}
`;

/* The page round the bar has no colour of its own: it only darkens and
   lightens what's behind it, so the bar looks cut into any background.
   Most of it is flat, with light that changes slowly. That part is worked out
   first, in a small picture, and the real one only adds the edges of shadows. */
const PAGE_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aOut;
out vec3 vPos, vNormal;
out float vOut;
${CAMERA}
void main() { vPos = aPos; vNormal = aNormal; vOut = aOut; gl_Position = camera(aPos); }`;
const PAGE_FS = /* glsl */ `#version 300 es
${LIGHTING}
in vec3 vPos, vNormal;
in float vOut;
uniform sampler2D uSmall;  // the small picture: sun, half the sky, and whether the edge of a shadow is near
uniform bool uAhead;       // while it's being made
out vec4 color;
void main() {
  if (uCasting) { color = vec4(1.); return; }
  vec3 n = normalize(vNormal), p = vPos + n * .012;
  if (uAhead) {
    if (vOut < .05) discard;
    vec2 wide = light(p, n, .15, .7, 12, 16, shuffle());
    color = vec4(step(.5, wide.x), wide.y * .5, wide.x > .001 && wide.x < .999 ? 1. : 0., 1.);
    return;
  }
  vec3 small = texture(uSmall, gl_FragCoord.xy / uScreen).rgb;
  vec2 l = vec2(small.r, small.g * 2.);
  if (vOut < .08) l = light(p, n, .05, .7, 6, 6, shuffle());
  else if (small.b > 0.) l.x = light(p, n, .05, 0., 6, 0, shuffle()).x;
  if (vOut < -.006) {
    vec3 soil = vec3(.045, .060, .016);
    color = vec4(develop(soil * (sunColor() * .8 * l.x + skyColor() * .4 * l.y)), 1.) * edges();
    return;
  }
  // how bright this spot is next to the flat, open page
  float lit = (.726 * l.x * max(dot(n, SUN), 0.) / SUN.z + .37 * l.y) / 1.096;
  float shade = pow(clamp(lit, 0., 1.), .4545), dark = (1. - shade) * mix(1., .8, uNight);
  float glow = clamp(lit - 1., 0., 1.) * mix(.8, .1, uNight);
  // at night, a rim of moonlight keeps the edge visible on black
  glow += uNight * .5 * smoothstep(.10, .0, abs(vOut - .02)) * clamp(dot(n, vec3(.3, -.6, .25)), 0., 1.);
  vec3 cool = mix(vec3(.13, .115, .13), vec3(0.), uNight);
  color = vec4(cool * dark + glow * mix(vec3(1.), vec3(.55, .68, 1.), uNight), clamp(dark + glow, 0., 1.)) * edges();
  color.a += (shuffle() - .5) / 255.; // so a slow fade has no steps in it
}`;

/* Shadows on grass and wool are soft, so they're looked up per point, not per pixel. */
const GRASS_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec2 aAt;     // -1 to 1 across, 0 to 1 up
layout(location = 1) in vec4 iPlace;  // x, y, height, which way it leans
layout(location = 2) in vec4 iLook;   // how far it leans, a random number, width, clump
out vec3 vNormal, vLook;
out vec2 vLight;
${CAMERA}
${SHADOWS}
uniform vec4 uFeet[6];                // the sheep pressing it down: x, y, size, weight
uniform float uTime;
void main() {
  float t = aAt.y, down = 0.;
  vec2 g = iPlace.xy, dir = vec2(cos(iPlace.w), sin(iPlace.w)), push = vec2(0.);
  for (int i = 0; i < 6; i++) {
    vec2 d = (g - uFeet[i].xy) / vec2(1.45, 1.);
    float m = smoothstep(1.15, .45, length(d) / uFeet[i].z) * uFeet[i].w;
    push += normalize(d + 1e-4) * m;
    down = max(down, m);
  }
  float wind = .014 * sin(uTime * 2.1 + g.x * 2. + g.y * 3.) + .006 * sin(uTime * 4.8 + g.x * 7.);
  float h = iPlace.z * (1. - .62 * down), wide = iLook.z * (1. - t * t * .85);
  vec2 bend = dir * iLook.x + push * .09 + vec2(wind, 0.), side = vec2(-dir.y, dir.x);
  vec3 p = vec3(g + bend * t * t + side * aAt.x * wide, ${f(FLOOR)} + h * t - dot(bend, bend) * t * 1.2);
  vNormal = normalize(cross(vec3(side, 0.), normalize(vec3(bend * 2. * t, h))) + vec3(side * aAt.x * .5, 0.));
  vLook = vec3(t, iLook.y, iLook.w);
  vLight = uCasting ? vec2(1.) : light(p + vec3(0., 0., .02), vec3(0., 0., 1.), .04, .09, 4, 3, iLook.y);
  gl_Position = camera(p);
}`;
const GRASS_FS = /* glsl */ `#version 300 es
${LIGHTING}
in vec3 vNormal, vLook;
in vec2 vLight;
out vec4 color;
void main() {
  if (uCasting) { color = vec4(1.); return; }
  vec3 n = normalize(vNormal);
  if (dot(n, VIEW) < 0.) n = -n;
  float t = vLook.x;
  vec3 base = mix(vec3(.048, .100, .014), vec3(.265, .420, .052), t) * mix(vec3(.80, .88, .9), vec3(1.22, 1.10, .9), vLook.y);
  base = mix(base, base * vec3(1.35, 1.12, .6), vLook.z * .5);
  vec2 l = vLight;
  float s = dot(n, SUN);
  vec3 c = sunColor() * .80 * l.x * (base * max(s, 0.) + base * vec3(1.2, 1.3, .5) * .6 * max(-s, 0.) + base * .22);
  c += skyColor() * .50 * l.y * (base * .55 + base * .5 * max(n.z, 0.));
  c = c * mix(.42, 1., t) + sunColor() * l.x * shine(n, .38) * .25;
  color = vec4(develop(c), 1.) * edges();
}`;

/* Wool is a lumpy ball drawn several times, each copy a little bigger and
   with more holes in it, until only the tips of the curls are left. */
const WOOL_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aDir;
layout(location = 1) in vec4 iTurn;
layout(location = 2) in vec4 iPos;    // xyz, how boxy
layout(location = 3) in vec4 iSize;   // half size, a random number
layout(location = 4) in vec4 iRest;   // half size before any squash, length of the wool
layout(location = 5) in vec4 iColor;  // rgb, how lumpy
out vec3 vPos, vNormal, vAt;
out vec2 vLight;
flat out vec4 vColor;
flat out vec4 vTurn;
${CAMERA}
${SHADOWS}
uniform sampler3D uLumps;
uniform float uShell;
void main() {
  float e = iPos.w;
  vec3 l = aDir * pow(pow(abs(aDir.x), e) + pow(abs(aDir.y), e) + pow(abs(aDir.z), e), -1. / e);
  vNormal = normalize(sign(aDir) * pow(abs(l) + 1e-5, vec3(e - 1.)) / iSize.xyz);
  vAt = l * iRest.xyz * 1.28 + iSize.w * vec3(3.7, 5.1, 2.3);
  float lump = textureLod(uLumps, vAt, 0.).a;
  vColor = iColor;
  vTurn = iTurn;
  vPos = spin(iTurn, l * iSize.xyz + vNormal * ((lump - .45) * iColor.w + uShell * iRest.w)) + iPos.xyz;
  if (!uCasting) {
    vec3 n = spin(iTurn, vNormal);
    vLight = light(vPos + n * .045, n, .07, .154, 6, 4, 0.);
  }
  gl_Position = camera(vPos);
}`;
const WOOL_FS = /* glsl */ `#version 300 es
${LIGHTING}
in vec3 vPos, vNormal, vAt;
in vec2 vLight;
flat in vec4 vColor;
flat in vec4 vTurn;
uniform sampler3D uLumps, uCurls;
uniform float uShell;
out vec4 color;
vec3 spin(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  if (uCasting) { color = vec4(1.); return; }
  float curl = texture(uCurls, vAt * 2.05).r, fine = texture(uCurls, vAt * 6.3).r;
  float high = .10 + .62 * curl + .34 * fine;
  float there = uShell < .01 ? 1. : smoothstep(uShell - .07, uShell + .05, high);
  if (there < .25) discard;
  vec4 lump = texture(uLumps, vAt);
  vec3 g = lump.rgb * 2. - 1., n = normalize(vNormal), flat_ = spin(vTurn, n);
  n = normalize(n - (g - n * dot(g, n)) * .85);
  vec2 e = vec2(.012, 0.);
  vec3 cg = vec3(texture(uCurls, vAt * 2.05 + e.xyy).r, texture(uCurls, vAt * 2.05 + e.yxy).r, texture(uCurls, vAt * 2.05 + e.yyx).r) - curl;
  n = spin(vTurn, normalize(n - (cg - n * dot(cg, n)) * 1.5));
  vec2 l = vLight;
  float deep = mix(.40, 1., smoothstep(0., .85, uShell / max(high, .2) * .55 + curl * .5)) * mix(.52, 1., smoothstep(.05, .75, lump.a));
  vec3 base = mix(vColor.rgb * vec3(.93, .82, .66), vColor.rgb, deep);
  float s = (dot(n, SUN) + .30) / 1.30, up = max((n.z + .25) / 1.25, 0.);
  vec3 c = base * deep * (sunColor() * .80 * max(s, 0.) * mix(.08, 1., l.x) + skyColor() * .45 * mix(.35, 1., l.y) * up);
  c += base * deep * vec3(.075, .068, .058) * mix(1., .25, uNight);
  c += base * sunColor() * pow(clamp(1. - dot(flat_, VIEW), 0., 1.), 2.5) * l.x * .20 * max(dot(flat_, SUN) + .4, 0.);
  // green light off the grass
  if (vPos.z < .3 && length(vec2(max(abs(vPos.x) - ${f(LONG - ROUND)}, 0.), vPos.y)) < ${f(ROUND)})
    c += base * deep * vec3(.030, .060, .008) * clamp(.5 - n.z, 0., 1.) * 1.2 * (1. - uNight);
  color = vec4(develop(c), 1.) * there * edges();
}`;

/* Faces and legs: a capsule with two ends of different sizes. */
const LIMB_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec4 iFrom;   // where it starts, and how thick
layout(location = 2) in vec4 iTo;
layout(location = 3) in vec4 iColor;  // w: 1 is a face
layout(location = 4) in vec4 iSide;
out vec3 vPos, vNormal, vFace;
flat out vec4 vColor;
${CAMERA}
void main() {
  vec3 z = normalize(iTo.xyz - iFrom.xyz), x = normalize(iSide.xyz - z * dot(iSide.xyz, z)), y = cross(z, x);
  vec3 d = x * aPos.x + y * aPos.y + z * aPos.z;
  vPos = mix(iFrom.xyz, iTo.xyz, aPos.w) + d * mix(iFrom.w, iTo.w, aPos.w);
  vNormal = normalize(d + z * (iFrom.w - iTo.w) / length(iTo.xyz - iFrom.xyz) * (1. - abs(aPos.z)));
  vFace = vec3(aPos.w + max(aPos.z, 0.) * .35, aPos.x, -aPos.y);
  vColor = iColor;
  gl_Position = camera(vPos);
}`;
const LIMB_FS = /* glsl */ `#version 300 es
${LIGHTING}
in vec3 vPos, vNormal, vFace;
flat in vec4 vColor;
out vec4 color;
void main() {
  if (uCasting) { color = vec4(1.); return; }
  vec3 n = normalize(vNormal), base = vColor.rgb;
  float rough = .62;
  if (vColor.w > .5) {
    // a paler muzzle, two nostrils and a mouth
    base = mix(base, base * 2.1 + vec3(.012, .006, .004), smoothstep(.45, 1., vFace.x) * .8);
    vec2 nose = vec2(abs(vFace.y) - .42, vFace.z - .30);
    base *= 1. - .85 * smoothstep(.17, .09, length(nose * vec2(1., 1.5))) * smoothstep(.95, 1.15, vFace.x);
    base *= 1. - .75 * smoothstep(.10, .03, abs(vFace.z + .38 - .22 * vFace.y * vFace.y)) * smoothstep(.9, 1.15, vFace.x) * smoothstep(.95, .7, abs(vFace.y));
    rough = .50;
  }
  vec2 l = light(vPos + n * .012, n, .035, .077, 2, 2, shuffle());
  float rim = clamp(1. - dot(n, VIEW), 0., 1.);
  vec3 c = base * (sunColor() * .85 * max((dot(n, SUN) + .15) / 1.15, 0.) * l.x + skyColor() * .62 * l.y) + base * .06 * mix(1., .4, uNight);
  c += (sunColor() * l.x * max(dot(n, SUN) + .3, 0.) * .050 + skyColor() * l.y * mix(.030, .16, uNight)) * pow(rim, 2.2);
  c += sunColor() * l.x * shine(n, rough) * .7 + skyColor() * l.y * .010 * max(n.z, 0.);
  color = vec4(develop(c), 1.) * edges();
}`;

const HEAD_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec4 iTurn;
layout(location = 2) in vec4 iPos;    // w: 0 is an ear, 1 is an eye
layout(location = 3) in vec4 iSize;   // w: how shut the eye is
layout(location = 4) in vec4 iLook;   // an ear's colour, or which way the eye looks and its pupil
out vec3 vPos, vNormal, vAt;
flat out vec4 vLook;
flat out vec2 vKind;
${CAMERA}
void main() {
  vec3 n = aPos.xyz, p = n * iSize.xyz;
  if (iPos.w < .5) { p.x *= 1. - .35 * n.y; p.z += .018 * n.y * n.y - .012 * n.x * n.x; }
  vAt = n;
  vPos = spin(iTurn, p) + iPos.xyz;
  vNormal = spin(iTurn, normalize(n / iSize.xyz));
  vLook = iLook;
  vKind = vec2(iPos.w, iSize.w);
  gl_Position = camera(vPos);
}`;
const HEAD_FS = /* glsl */ `#version 300 es
${LIGHTING}
in vec3 vPos, vNormal, vAt;
flat in vec4 vLook;
flat in vec2 vKind;
out vec4 color;
void main() {
  if (uCasting) { color = vec4(1.); return; }
  vec3 n = normalize(vNormal), c;
  vec2 l = light(vPos + n * .012, n, .035, .077, 2, 2, shuffle());
  float s = max((dot(n, SUN) + .2) / 1.2, 0.);
  if (vKind.x > .5) {
    vec3 at = normalize(vAt);
    vec3 base = mix(vec3(.86, .83, .78), vec3(.010, .008, .008), smoothstep(vLook.w - .03, vLook.w + .03, dot(at, normalize(vLook.xyz))));
    c = base * (sunColor() * .62 * s * mix(.35, 1., l.x) + skyColor() * .55 * mix(.45, 1., l.y) * max(n.z + .1, 0.) + mix(.10, .20, uNight));
    float lid = smoothstep(-.06, .06, at.z - (.80 - 1.75 * vKind.y));
    vec3 r = reflect(-VIEW, n);
    c += (1. - lid) * (smoothstep(.945, .975, dot(r, normalize(vec3(-.55, .05, .83)))) * 2.2 + smoothstep(.95, 1., dot(r, normalize(vec3(.6, -.5, .55)))) * .18) * mix(1., .4, uNight);
    c = mix(c, vec3(.075, .062, .058) * (sunColor() * .85 * s * mix(.35, 1., l.x) + skyColor() * .6 * l.y + .08) + sunColor() * l.x * shine(n, .5) * .5, lid);
  } else {
    vec3 base = mix(vLook.rgb, vLook.rgb * vec3(2.6, 1.9, 1.7) + vec3(.02, .008, .006), smoothstep(.1, .7, vAt.z) * vLook.w);
    c = base * (sunColor() * .85 * s * l.x + skyColor() * .62 * l.y) + base * .06;
    c += (sunColor() * l.x * .045 + skyColor() * l.y * .025) * pow(clamp(1. - dot(n, VIEW), 0., 1.), 2.2);
  }
  color = vec4(develop(c), 1.) * edges();
}`;

const WOOD_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aCorner;
layout(location = 2) in vec4 iTurn;
layout(location = 3) in vec4 iPos;    // w: how round the edges are
layout(location = 4) in vec4 iSize;   // half size, a random number
out vec3 vPos, vNormal, vAt;
flat out vec4 vSize;
${CAMERA}
void main() {
  vAt = aCorner * (iSize.xyz - iPos.w) + aPos * iPos.w;
  vSize = iSize;
  vPos = spin(iTurn, vAt) + iPos.xyz;
  vNormal = spin(iTurn, aPos);
  gl_Position = camera(vPos);
}`;
const WOOD_FS = /* glsl */ `#version 300 es
${LIGHTING}
in vec3 vPos, vNormal, vAt;
flat in vec4 vSize;
uniform sampler3D uLumps, uCurls;
out vec4 color;
void main() {
  if (uCasting) { color = vec4(1.); return; }
  vec3 n = normalize(vNormal);
  float grain = texture(uLumps, vec3(vAt.x * .42, vAt.yz * 3.1) + vSize.w * 7.3).a;
  float streak = texture(uCurls, vec3(vAt.x * .16, vAt.yz * 2.6) + vSize.w * 3.1).r;
  float worn = texture(uLumps, vec3(vAt.x * 1.7, vAt.yz * 2.) + vSize.w).a;
  float end = smoothstep(vSize.x - .012, vSize.x - .002, abs(vAt.x));
  float rings = .5 + .5 * sin(length(vAt.yz + vec2(.012, .009)) * 430.);
  float t = mix(smoothstep(.15, .85, streak) * .6 + grain * .5, rings * .8 + .1, end);
  vec3 base = mix(vec3(.175, .082, .034), vec3(.470, .268, .128), clamp(t, 0., 1.)) * (.82 + .36 * worn);
  vec2 l = light(vPos + n * .012, n, .035, .077, 2, 2, shuffle());
  vec3 c = base * (sunColor() * .86 * max(dot(n, SUN), 0.) * l.x + skyColor() * .52 * l.y) + base * vec3(.070, .062, .050);
  c = (c + sunColor() * l.x * shine(n, .46) * .45) * mix(.72, 1., smoothstep(0., .09, vPos.z));
  color = vec4(develop(c), 1.) * edges();
}`;

/* The two noise textures the wool is made of, worked out on the GPU once. */
const NOISE_VS = /* glsl */ `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID << 1 & 2, gl_VertexID & 2) * 2. - 1., 0., 1.); }`;
const NOISE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform vec3 uSlice;   // which layer, the texture's size, cells across it
uniform bool uCurly;
out vec4 color;
uvec3 scramble(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
void main() {
  int cells = int(uSlice.z);
  vec3 at = vec3(gl_FragCoord.xy - .5, uSlice.x) / uSlice.y * uSlice.z, near = vec3(0.);
  ivec3 cell = ivec3(at), which = ivec3(0);
  float best = 9.;
  for (int k = 0; k < 27; k++) {
    ivec3 o = cell + ivec3(k % 3, k / 3 % 3, k / 9) - 1, c = (o + cells) % cells;
    vec3 d = vec3(o) + .1 + .8 * vec3(scramble(uvec3(c) + 11u)) / 4294967295. - at;
    if (dot(d, d) < best) { best = dot(d, d); near = d; which = c; }
  }
  if (!uCurly) {
    // round lumps: which way they slope, and how high
    float high = 1. - best * 1.55;
    color = high > 0. ? vec4(.5 + .72 * near, high) : vec4(.5, .5, .5, 0.);
    return;
  }
  // a spiral in every cell, each turned its own way
  vec3 r = vec3(scramble(uvec3(which) + 77u)) / 4294967295.;
  float a = r.x * 6.2832, z = 2. * r.y - 1., s = sqrt(1. - z * z);
  vec3 axis = vec3(s * cos(a), s * sin(a), z), u = normalize(abs(z) < .9 ? vec3(-axis.y, axis.x, 0.) : vec3(0., -axis.z, axis.y)), v = cross(axis, u);
  vec2 q = vec2(dot(near, u), dot(near, v));
  color = vec4((.18 + .82 * pow(.5 + .5 * cos(atan(q.y, q.x) - length(q) * 15.), .8)) * (1. - best * .75));
}`;

/* -------------------------------------------------------------------------- */
/*  WebGL helpers                                                             */
/* -------------------------------------------------------------------------- */

function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(p, shader);
  }
  gl.linkProgram(p); // asking how it went would hold up the page until it's done
  const places = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(p, name));
    return places.get(name)!;
  };
  return { p, at };
}

interface Shape {
  verts: number[];
  /** Numbers per attribute. */
  layout: number[];
  index: number[];
}

/** A shape on the GPU, drawn once or many times with a row of data per copy. */
function upload(gl: WebGL2RenderingContext, shape: Shape, perCopy: number[] = [], max = 0) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  let place = 0;
  const attributes = (layout: number[], divisor: number) => {
    const stride = layout.reduce((a, b) => a + b, 0) * 4;
    let offset = 0;
    for (const n of layout) {
      gl.enableVertexAttribArray(place);
      gl.vertexAttribPointer(place, n, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(place, divisor);
      offset += n * 4;
      place++;
    }
    return stride;
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(shape.verts), gl.STATIC_DRAW);
  attributes(shape.layout, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(shape.index), gl.STATIC_DRAW);
  const rows = gl.createBuffer();
  if (max) {
    gl.bindBuffer(gl.ARRAY_BUFFER, rows);
    const stride = attributes(perCopy, 1);
    gl.bufferData(gl.ARRAY_BUFFER, max * stride, gl.DYNAMIC_DRAW);
  }
  gl.bindVertexArray(null);
  return {
    fill(data: Float32Array) {
      gl.bindBuffer(gl.ARRAY_BUFFER, rows);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    },
    draw(copies = 1, count = shape.index.length) {
      gl.bindVertexArray(vao);
      gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0, copies);
    },
  };
}

/** A cube of noise that repeats, one layer at a time. */
function noise(gl: WebGL2RenderingContext, shader: ReturnType<typeof program>, size: number, cells: number, curly: boolean) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, texture);
  gl.texStorage3D(gl.TEXTURE_3D, Math.floor(Math.log2(size)) + 1, curly ? gl.R8 : gl.RGBA8, size, size, size);
  const buffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
  gl.viewport(0, 0, size, size);
  gl.useProgram(shader.p);
  gl.uniform1i(shader.at("uCurly"), curly ? 1 : 0);
  for (let z = 0; z < size; z++) {
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, 0, z);
    gl.uniform3f(shader.at("uSlice"), z, size, cells);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(buffer);
  gl.generateMipmap(gl.TEXTURE_3D);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  return texture;
}

/* -------------------------------------------------------------------------- */
/*  Shapes                                                                    */
/* -------------------------------------------------------------------------- */

/** Triangles for a grid of (w + 1) x (h + 1) points. */
function gridIndex(w: number, h: number, from = 0) {
  const out: number[] = [];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const a = from + j * (w + 1) + i;
      out.push(a, a + 1, a + w + 1, a + 1, a + w + 2, a + w + 1);
    }
  return out;
}

/** The bar cut into the page: one cross-section swept round its outline. */
function pageShape(): Shape & { near: number } {
  // [distance out from the wall, height, normal out, normal up]
  const cut: [number, number, number, number][] = [];
  const lip = 0.045;
  for (let i = 0; i <= 3; i++) cut.push([-ROUND + ((ROUND - 0.03) * i) / 3, FLOOR, 0, 1]);
  cut.push([-0.007, FLOOR, -0.7, 0.7], [-0.005, FLOOR + 0.02, -1, 0], [0.004, -lip, -1, 0]);
  for (let i = 1; i <= 8; i++) {
    const a = ((i / 8) * Math.PI) / 2;
    cut.push([0.004 + lip * (1 - Math.cos(a)), -lip + (lip + 0.022) * Math.sin(a), -Math.cos(a), Math.sin(a)]);
  }
  for (let i = 1; i <= 10; i++) {
    const u = i / 10;
    const slope = ((-0.022 * 0.5 * Math.PI) / 0.2) * Math.sin(Math.PI * u);
    const l = Math.hypot(slope, 1);
    cut.push([0.004 + lip + 0.2 * u, 0.011 * (1 + Math.cos(Math.PI * u)), -slope / l, 1 / l]);
  }
  const near = cut.length - 1;
  for (const x of [0.6, 1.4, 3, 6]) cut.push([x, 0, 0, 1]);

  const around = 180;
  const half = LONG - ROUND;
  const verts: number[] = [];
  for (const [out, z, nOut, nUp] of cut)
    for (let i = 0; i <= around; i++) {
      let s = (i / around) * (TAU + 4 * half);
      let cx = half;
      let nx = 0;
      let ny = 1;
      if (s < Math.PI) [nx, ny] = [Math.sin(s), -Math.cos(s)];
      else if ((s -= Math.PI) < 2 * half) cx = half - s;
      else if ((s -= 2 * half) < Math.PI) [cx, nx, ny] = [-half, -Math.sin(s), Math.cos(s)];
      else [cx, ny] = [-half + s - Math.PI, -1];
      verts.push(cx + nx * (ROUND + out), ny * (ROUND + out), z, nx * nOut, ny * nOut, nUp, out);
    }
  return { verts, layout: [3, 3, 1], index: gridIndex(around, cut.length - 1), near: near * around * 6 };
}

/** The six sides of a cube as grids: `make` turns each point into a vertex. */
function cubeShape(n: number, layout: number[], make: (u: number, v: number, side: (u: number, v: number) => Vec3) => number[]): Shape {
  const verts: number[] = [];
  const index: number[] = [];
  const sides: ((u: number, v: number) => Vec3)[] = [
    (u, v) => [1, u, v],
    (u, v) => [-1, v, u],
    (u, v) => [v, 1, u],
    (u, v) => [u, -1, v],
    (u, v) => [u, v, 1],
    (u, v) => [v, u, -1],
  ];
  sides.forEach((side, k) => {
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) verts.push(...make((i / n) * 2 - 1, (j / n) * 2 - 1, side));
    index.push(...gridIndex(n, n, k * (n + 1) ** 2));
  });
  return { verts, layout, index };
}
const even = (u: number) => Math.tan((u * Math.PI) / 4);
const ballShape = (n: number) => cubeShape(n, [3], (u, v, side) => normalize(side(even(u), even(v))));
/** A box with room for round edges: the corner each point belongs to, and its direction from there. */
const plankShape = () =>
  cubeShape(9, [3, 3], (u, v, side) => {
    const round = (x: number) => Math.sign(x) * even(Math.max(0, (Math.abs(x) - 1 / 9) / (1 - 1 / 9)));
    return [...normalize(side(round(u), round(v))), ...side(Math.sign(u) || 1, Math.sign(v) || 1)];
  });

function capsuleShape(around = 14, along = 10): Shape {
  const verts: number[] = [];
  for (let j = 0; j <= along; j++)
    for (let i = 0; i <= around; i++) {
      const t = (j / along) * Math.PI;
      const a = (i / around) * TAU;
      const end = j < along / 2 ? 1 : j > along / 2 ? 0 : 0.5;
      verts.push(Math.sin(t) * Math.cos(a), Math.sin(t) * Math.sin(a), Math.cos(t), end);
    }
  return { verts, layout: [4], index: gridIndex(around, along) };
}

const BLADE: Shape = { verts: [], layout: [2], index: gridIndex(1, 3) };
for (let j = 0; j <= 3; j++) BLADE.verts.push(-1, j / 3, 1, j / 3);

function grassRows(count: number) {
  const rows: number[] = [];
  const thick = Math.sqrt(9000 / count);
  while (rows.length < count * 8) {
    const x = rand(-LONG, LONG);
    const y = rand(-ROUND, ROUND);
    if (Math.hypot(Math.max(Math.abs(x) - (LONG - ROUND), 0), y) > ROUND - 0.022) continue;
    const clump = 0.5 + 0.5 * Math.sin(x * 3.1 + Math.sin(y * 7) * 1.3) * Math.cos(y * 5 + x * 1.7);
    rows.push(x, y, rand(0.115, 0.185) * (0.85 + 0.25 * clump), rand(0, TAU), rand(0.02, 0.085), Math.random(), rand(0.01, 0.016) * thick, clump);
  }
  return new Float32Array(rows);
}

/** Two posts and two rails: middle, half size, turn, roundness, a random number. */
const PLANKS: [Vec3, Vec3, Quat, number, number][] = [
  [[-FENCE.half, 0, FENCE.high / 2 - 0.02], [FENCE.high / 2 + 0.03, 0.062, 0.058], qaxis(0, 1, 0, -Math.PI / 2), 0.022, 0.1],
  [[FENCE.half, 0, FENCE.high / 2 - 0.005], [FENCE.high / 2 + 0.05, 0.06, 0.062], qaxis(0, 1, 0, -Math.PI / 2), 0.022, 0.6],
  [[0, -0.07, FENCE.high * 0.82], [FENCE.half + 0.125, 0.026, 0.056], qaxis(0, 1, 0, 0.028), 0.012, 0.33],
  [[0.01, -0.068, FENCE.high * 0.38], [FENCE.half + 0.1, 0.026, 0.054], qaxis(0, 1, 0, -0.022), 0.012, 0.82],
];

/* -------------------------------------------------------------------------- */
/*  The flock                                                                 */
/* -------------------------------------------------------------------------- */

const COUNT = 6;
/** The progress at which each sheep sets off. The last one only gets in at 100. */
const SETS_OFF = [2, 18, 35, 52, 69, 84];
/** Trotting speed, room each one takes at rest, where a hop starts and ends. */
const TROT = 4.2;
const ROOM = 1.3;
const LANDS = 2.75;
const HOP = 1.9;
/** The first one's place, and where they come from. */
const FIRST = -2.66;
const FAR = BOX.right + 0.7;
const GRAVITY = 13;

/* The last sheep follows a script, in seconds. It hits the wool and lands on
   its backside, gets up and waits. At 100 it backs up, charges, sticks halfway
   and pops in. */
const JUMP = 2.92;
const BUMP = 3.215;
const SIT = 3.62;
const WAIT = 5.05;
const PAW = 5.72;
const CHARGE = 6.17;
const HIT = 6.6;
const POP = 7.33;
const START = JUMP - (FAR - 4.956) / TROT;
const OUTSIDE = 4.92;
const RUN_UP = 0.78;

/** How each one flies when they burst out: delay, speed, tumble, turn. */
const BURST = [
  { wait: 0.2, v: [-3.0, 0.95, 4.9], pitch: 0, roll: 1, turn: -0.25 },
  { wait: 0.09, v: [-1.7, -1.9, 5.7], pitch: 1, roll: 0, turn: 0.55 },
  { wait: 0.0, v: [-0.8, 2.1, 6.3], pitch: -1, roll: 0, turn: -1.15 },
  { wait: 0.05, v: [1.25, -1.75, 6.4], pitch: 0, roll: -1, turn: 2.15 },
  { wait: 0.14, v: [2.6, 1.75, 5.2], pitch: 1, roll: 0, turn: Math.PI + 0.35 },
  { wait: 0.24, v: [1.9, -1.7, 6.9], pitch: -1, roll: 0, turn: Math.PI - 0.3 },
] as const;

const FLUFF = [1.1, 1, 0.97, 1.03, 0.99, 1.08];
const WOOL_COLOR: Vec3[] = [[0.88, 0.835, 0.755], [0.86, 0.82, 0.75], [0.885, 0.845, 0.775], [0.855, 0.81, 0.73], [0.88, 0.84, 0.77], [0.88, 0.835, 0.755]];
const SKIN: Vec3 = [0.022, 0.019, 0.019];
/** Which way each one looks when it has nothing better to do. */
const GLANCE = [0, 0.42, 0.3, 0.5, 0.36, 0];
const SQUEEZED = [0.15, 0.75, 0.35, 1.05, 0.5, 0.95];

type Mode = "away" | "run" | "hop" | "in" | "script" | "burst";

interface Sheep {
  i: number;
  mode: Mode;
  /** Seconds in this mode, or how far through the script it is. */
  t: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  yaw: number;
  pitch: number;
  roll: number;
  /** 0 to 1: legs trotting, off the ground, sitting. */
  run: number;
  air: number;
  sit: number;
  /** 1 paws the ground, 2 kicks with both back legs. */
  kick: number;
  /** Where the burst or the charge began. */
  from: Vec3;
  /** How tall it is over its usual height, and how flat its ears are, on springs. */
  tall: number;
  tallV: number;
  ear: number;
  earV: number;
  walked: number;
  squeeze: number;
  look: number;
  nod: number;
  wide: number;
  blink: number;
  /** Seconds until it next blinks and next glances at you. */
  nextBlink: number;
  nextGlance: number;
}

interface Tuft {
  t: number;
  p: Vec3;
  v: Vec3;
  size: number;
  spin: number;
  axis: Vec3;
  life: number;
  sway: number;
}

const newSheep = (i: number): Sheep => ({
  i, mode: "away", t: 0, x: FAR, y: 0, z: 0, vx: 0, yaw: Math.PI, pitch: 0, roll: 0, run: 0, air: 0, sit: 0, kick: 0, from: [0, 0, 0],
  tall: 0, tallV: 0, ear: 0, earV: 0, walked: i * 0.7, squeeze: 1, look: 0, nod: 0, wide: 0, blink: 0, nextBlink: rand(0.6, 3), nextGlance: rand(2, 6),
});

/** Where the last sheep is while it forces its way in, `a` seconds after hitting the others. */
const forcing = (a: number) => {
  const u = clamp((a - (POP - HIT) + 0.05) / 0.1);
  return (
    3.92 - 0.5 * (1 - Math.exp(-a * 16)) - 0.14 * smooth(a, 0.15, 0.7) - 0.02 * Math.sin(a * 38) * smooth(a, 0.08, 0.2) * (1 - smooth(a, 0.6, 0.72)) -
    0.56 * u * u * (3 - 2 * u)
  );
};

const compile = (gl: WebGL2RenderingContext) => ({
  pageShader: program(gl, PAGE_VS, PAGE_FS),
  grassShader: program(gl, GRASS_VS, GRASS_FS),
  woodShader: program(gl, WOOD_VS, WOOD_FS),
  limbShader: program(gl, LIMB_VS, LIMB_FS),
  headShader: program(gl, HEAD_VS, HEAD_FS),
  woolShader: program(gl, WOOL_VS, WOOL_FS),
  noiseShader: program(gl, NOISE_VS, NOISE_FS),
});

/**
 * Draws the loader inside `element`. Returns null where WebGL2 isn't available.
 * It's made when it's about to be seen, and its shaders compile in the
 * background, so it never holds up the page it's on.
 */
export function createFlock(element: HTMLElement, options: FlockOptions = {}): Flock | null {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "high-performance" });
  if (!gl) return null;

  let flock: Flock | null = null;
  let value = 0;
  let dark = options.dark ?? false;
  let later = 0;
  const near = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      near.disconnect();
      const background = gl.getExtension("KHR_parallel_shader_compile");
      const shaders = compile(gl);
      const start = () => {
        if (background && Object.values(shaders).some(({ p }) => !gl.getProgramParameter(p, background.COMPLETION_STATUS_KHR))) {
          later = window.setTimeout(start, 16);
          return;
        }
        flock = build(element, canvas, gl, shaders, { ...options, dark });
        flock.set(value);
      };
      start();
    },
    { rootMargin: "100%" },
  );
  near.observe(element);

  return {
    set(to) {
      value = to;
      flock?.set(to);
    },
    setDark(to) {
      dark = to;
      flock?.setDark(to);
    },
    destroy() {
      near.disconnect();
      clearTimeout(later);
      flock?.destroy();
      canvas.remove();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

function build(element: HTMLElement, canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, shaders: ReturnType<typeof compile>, options: FlockOptions): Flock {
  const { still = false, onDone } = options;
  const { pageShader, grassShader, woodShader, limbShader, headShader, woolShader, noiseShader } = shaders;
  const percent = (x: number) => `${(x * 100).toFixed(3)}%`;
  const [boxW, boxH] = [BOX.right - BOX.left, BOX.top - BOX.bottom];
  canvas.style.cssText = `position:absolute;pointer-events:none;max-width:none;left:${percent((VIEW.left - BOX.left) / boxW)};top:${percent((BOX.top - VIEW.top) / boxH)};width:${percent((VIEW.right - VIEW.left) / boxW)};height:${percent((VIEW.top - VIEW.bottom) / boxH)};opacity:${still ? 1 : 0};transition:opacity .3s`;

  // ---- what it's made of
  const pageData = pageShape();
  const page = upload(gl, pageData);
  const blades = grassRows(Math.round(clamp(element.clientWidth * 9, 3500, 9000)));
  const grassCount = blades.length / 8;
  const grass = upload(gl, BLADE, [4, 4], grassCount);
  grass.fill(blades);
  const wood = upload(gl, plankShape(), [4, 4, 4], PLANKS.length);
  const limbs = upload(gl, capsuleShape(), [4, 4, 4, 4], COUNT * 9);
  const heads = upload(gl, capsuleShape(), [4, 4, 4, 4], COUNT * 4);
  const MAX_TUFTS = 30;
  const wool = upload(gl, ballShape(16), [4, 4, 4, 4, 4], COUNT * 3 + MAX_TUFTS);
  const woolRows = new Float32Array((COUNT * 3 + MAX_TUFTS) * 20);
  const limbRows = new Float32Array(COUNT * 9 * 16);
  const headRows = new Float32Array(COUNT * 4 * 16);
  const woodRows = new Float32Array(PLANKS.length * 12);

  gl.disable(gl.DEPTH_TEST);
  const empty = gl.createVertexArray();
  gl.bindVertexArray(empty);
  gl.activeTexture(gl.TEXTURE1);
  const lumps = noise(gl, noiseShader, 64, 5, false);
  gl.activeTexture(gl.TEXTURE2);
  const curls = noise(gl, noiseShader, 128, 9, true);

  // every light's shadow map is a tile of one texture
  const [tileW, tileH] = element.clientWidth < 520 ? [512, 288] : [768, 432];
  const shadows = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, shadows);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, tileW * TILES, tileH * TILES);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const shadowBuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadows, 0);
  gl.drawBuffers([gl.NONE]);

  // the small picture of the page's light
  const small = gl.createTexture();
  const smallBuffer = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, small);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, smallBuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, small, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const quarter = (x: number) => Math.ceil(x / 4);

  let sharpness = Math.min(window.devicePixelRatio || 1, 2);
  function place() {
    const width = Math.max(1, Math.round(((element.clientWidth * (VIEW.right - VIEW.left)) / boxW) * sharpness));
    const height = Math.max(1, Math.round((width * (VIEW.top - VIEW.bottom)) / (VIEW.right - VIEW.left)));
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, small);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, quarter(width), quarter(height), 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  // ---- what's going on
  const flock = Array.from({ length: COUNT }, (_, i) => newSheep(i));
  const last = flock[COUNT - 1]!;
  const tufts: Tuft[] = [];
  let value = 0;
  let clock = 0;
  let sinceSetOff = 9;
  let sinceBurst = 9;
  let sinceDone = -1; // -1 until the last one is in
  let night = options.dark ? 1 : 0;
  let wantNight = night;
  /** Knocks the fence has taken: when, and how hard. */
  let knocks: [number, number, number][] = [];
  const knock = (hard: number, fades: number) => knocks.push([clock, hard, fades]);

  const start = (s: Sheep, mode: Mode, t = 0) => {
    s.mode = mode;
    s.t = t;
  };
  const inBar = (s: Sheep) => s.mode === "in" || (s === last && s.mode === "script" && s.t >= HIT);

  function puff(n: number, x: () => number, up: number) {
    for (let k = 0; k < n && tufts.length < MAX_TUFTS; k++) {
      const a = rand(0, TAU);
      const u = rand(0.4, 1);
      tufts.push({
        t: -rand(0, 0.2), p: [x(), rand(-0.3, 0.3), 0.35], v: [Math.cos(a) * u * 3.2, Math.sin(a) * u * 2.2, rand(0.35, 1) * up],
        size: rand(0.045, 0.105), spin: rand(-4, 4), axis: [rand(-1, 1), rand(-1, 1), rand(-1, 1)], life: rand(1.7, 3), sway: rand(0, 6),
      });
    }
  }

  function burst() {
    let any = false;
    for (const s of flock) {
      if (s.mode === "away" || s.mode === "burst") continue;
      any = true;
      // those still outside just trot off again
      const flies = inBar(s) || s.mode === "hop";
      s.from = [s.x, s.y, s.z];
      start(s, "burst", flies ? -BURST[s.i]!.wait : 9);
    }
    if (any) {
      sinceBurst = 0;
      if (flock.some((s) => s.mode === "burst" && s.t < 9)) {
        puff(22, () => rand(-3, 3), 8.5);
        knock(0.05, 7);
      }
    }
    sinceDone = -1;
  }

  /** The five in front: bodies on a line that can only push each other. */
  function queue(dt: number) {
    const pushed = new Array<number>(COUNT).fill(0);
    for (const s of flock) {
      if (s === last || s.mode !== "in") continue;
      const front = flock[s.i - 1];
      const behind = front && (front.mode === "in" ? front : undefined);
      const there = behind ? s.x - behind.x < ROOM + 0.02 : s.x < FIRST + 0.05;
      pushed[s.i]! += there ? -1.1 - s.vx * 2.2 : (-TROT - s.vx) * 3.2;
      if (s.i === 0 && s.x < FIRST) pushed[0]! += (FIRST - s.x) * 900 - s.vx * 26;
      if (behind) {
        const gap = s.x - behind.x - ROOM;
        if (gap < 0) {
          const k = 420 * -gap + 22 * (behind.vx - s.vx);
          pushed[s.i]! += k;
          pushed[s.i - 1]! -= k;
        }
      }
    }
    const fifth = flock[COUNT - 2]!;
    if (inBar(last) && fifth.mode === "in") {
      const gap = last.x - fifth.x - ROOM;
      if (gap < 0) pushed[fifth.i]! -= 900 * -gap + 10 * (fifth.vx - clamp(last.vx, -14, 14));
    }
    for (const s of flock) {
      if (s === last || s.mode !== "in") continue;
      s.vx += pushed[s.i]! * dt;
      s.x += s.vx * dt;
      s.run = clamp(Math.abs(s.vx) / 3.2);
    }
  }

  function followScript(s: Sheep, dt: number) {
    const before = s.t;
    const packed = flock.every((o) => o === last || (o.mode === "in" && Math.abs(o.vx) < 0.6));
    // waits at the fence for the last of the progress
    const held = before <= WAIT && before + dt > WAIT && !(value >= 100 && packed);
    if (!held) s.t += dt;
    const t = s.t;
    const crossed = (at: number) => before < at && t >= at;
    if (crossed(BUMP)) {
      flock[COUNT - 2]!.vx -= 4.7;
      s.tallV -= 2.2;
      knock(0.035, 9);
      puff(3, () => 3.1, 4);
    }
    if (crossed(SIT)) s.tallV -= 5.2;
    if (crossed(4.2)) s.tallV -= 1.6;
    if (crossed(CHARGE)) s.from = [s.x, 0, 0];
    if (crossed(HIT)) {
      s.tallV -= 2.4;
      knock(0.11, 6);
    }
    if (crossed(POP)) {
      s.tallV += 3.5;
      knock(0.15, 5);
      puff(7, () => rand(2.2, 3.4), 6);
    }

    s.y = s.z = s.pitch = s.roll = s.run = s.air = s.sit = s.kick = 0;
    s.yaw = Math.PI;
    const old = s.x;
    const hitAt = 4.956 - TROT * (BUMP - JUMP);
    if (t < JUMP) {
      s.x = 4.956 + TROT * (JUMP - t);
      s.run = 1;
    } else if (t < BUMP) {
      const a = t - JUMP;
      s.x = 4.956 - TROT * a;
      s.z = 3.81 * a - (GRAVITY * a * a) / 2;
      s.pitch = 0.42 * smooth(a, 0, 0.1);
      s.air = 1;
    } else if (t < SIT) {
      const a = (t - BUMP) / (SIT - BUMP);
      const up = BUMP - JUMP;
      s.x = mix(hitAt, OUTSIDE - 0.12, a);
      s.z = mix(3.81 * up - (GRAVITY * up * up) / 2, 0, a) + 4 * 0.46 * a * (1 - a);
      s.pitch = mix(0.42, 1.05, smooth(a, 0, 0.7));
      s.air = 1;
      s.sit = smooth(a, 0.6, 1);
    } else if (t < WAIT) {
      const a = t - SIT;
      const up = smooth(t, 3.98, 4.22);
      s.x = OUTSIDE - 0.12 * Math.exp(-a * 9);
      s.sit = 1 - up;
      s.pitch = mix(1.02 + 0.06 * Math.sin(a * 22) * Math.exp(-a * 7), 0, up);
      s.z = 0.09 * Math.sin(Math.PI * clamp((t - 3.98) / 0.24));
      // tapping a foot while it waits
      if (held) {
        const k = clock % 3.4;
        s.kick = 0.75 * pulse(k, 2.1, 2.75, 0.1);
      }
    } else if (t < CHARGE) {
      s.x = OUTSIDE + RUN_UP * smooth(t, WAIT, PAW - 0.02);
      s.run = 0.5 * pulse(t, WAIT, PAW, 0.1);
      s.kick = pulse(t, PAW + 0.02, CHARGE, 0.08);
      s.x += 0.035 * Math.sin(((t - PAW) * TAU) / 0.2) * s.kick;
    } else if (t < HIT) {
      const a = t - CHARGE;
      const u = clamp((t - HIT + 0.2) / 0.2);
      s.x = s.from[0] - (s.from[0] - 3.92) * (a / (HIT - CHARGE)) ** 2;
      s.z = 0.44 * Math.sin((u * Math.PI) / 2);
      s.air = smooth(u, 0.05, 0.4);
      s.pitch = mix(-0.1 * smooth(a, 0, 0.1), 0.24 * Math.sin(u * Math.PI), smooth(u, 0, 0.3));
      s.run = smooth(a, 0, 0.08) * (1 - s.air);
    } else {
      const a = t - HIT;
      const inside = clamp((t - POP + 0.05) / 0.1);
      s.x = forcing(a);
      s.z = mix(0.24 + 0.2 * Math.exp(-a * 13) + 0.06 * Math.sin(a * 26) * smooth(a, 0, 0.1), FLOOR, inside);
      s.pitch = mix(-0.4 * smooth(a, 0, 0.08) - 0.1 * Math.sin(a * 26), 0, inside);
      s.roll = 0.2 * Math.sin(a * 33) * (1 - inside) * smooth(a, 0.1, 0.2);
      s.yaw += 0.17 * Math.sin(a * 31 + 1) * (1 - inside);
      s.air = 1 - smooth(a, 0, 0.09);
      s.kick = 2 * (1 - inside) * smooth(a, 0.02, 0.1);
      if (inside >= 1 && sinceDone < 0 && t > POP + 0.2) {
        sinceDone = 0;
        onDone?.();
      }
    }
    s.vx = (s.x - old) / dt;
  }

  function flyOut(s: Sheep, dt: number) {
    const b = BURST[s.i]!;
    s.t += dt;
    s.kick = s.sit = s.run = 0;
    if (s.t < 0) return;
    if (s.t >= 9) {
      // was never in: turns round and trots off
      s.yaw = Math.PI * (1 - smooth(s.t - 9, 0, 0.35));
      s.x += TROT * smooth(s.t - 9, 0.15, 0.4) * dt;
      s.z = s.pitch = s.roll = 0;
      s.air = 0;
      s.run = smooth(s.t - 9, 0.1, 0.3);
      if (s.x > FAR) start(s, "away");
      return;
    }
    const long = (b.v[2] + Math.sqrt(Math.max(0, b.v[2] ** 2 + 2 * GRAVITY * s.from[2]))) / GRAVITY;
    const a = Math.min(s.t, long);
    const u = a / long;
    const tumble = TAU * smooth(u, 0.06, 0.94);
    if (s.t - dt < 0) s.tallV += 5;
    if (s.t >= long && s.t - dt < long) s.tallV -= 6.4;
    s.yaw = Math.PI + b.turn * smooth(u, 0.1, 1);
    s.pitch = b.pitch * tumble;
    s.roll = b.roll * tumble;
    s.air = 1 - smooth(u, 0.93, 1);
    s.x = s.from[0] + b.v[0] * a;
    s.y = s.from[1] + b.v[1] * a;
    s.z = Math.max(0, s.from[2] + b.v[2] * a - (GRAVITY * a * a) / 2);
    const after = Math.max(0, s.t - long - 0.1);
    if (after > 0) {
      const d = after < 0.3 ? 9 * after * after : 5.4 * (after - 0.15);
      s.x += Math.cos(s.yaw) * d;
      s.y += Math.sin(s.yaw) * d;
      s.z = 0;
      s.run = smooth(after, 0, 0.14);
      if (s.x < VIEW.left - 0.8 || s.x > FAR || s.y > 4.6 || s.y < -3.2) start(s, "away");
    }
  }

  function step(dt: number) {
    clock += dt;
    sinceSetOff += dt;
    sinceBurst += dt;
    if (sinceDone >= 0) sinceDone += dt;
    night += clamp(wantNight - night, -dt * 1.6, dt * 1.6);

    // the next one sets off
    const next = flock.find((s) => s.mode === "away");
    const flying = flock.some((s) => s.mode === "burst" && s.t < 9 && s.z > 0.05);
    if (next && !flying && sinceBurst > 0.9 && sinceSetOff > 0.46 && value >= SETS_OFF[next.i]!) {
      const ready = flock.every((s) => s.i >= next.i || s.mode === "in" || s.mode === "run" || s.mode === "hop");
      const settled = flock.every((s) => s.i >= next.i || (s.mode === "in" && Math.abs(s.vx) < 0.6));
      if (next !== last ? ready : settled) {
        Object.assign(next, newSheep(next.i), { nextBlink: next.nextBlink });
        // already at 100: no time to bounce off first
        if (next !== last) start(next, "run");
        else start(next, "script", value >= 100 ? CHARGE - 1e-4 : START);
        sinceSetOff = 0;
      }
    }

    queue(dt);
    for (const s of flock) {
      if (s.mode === "away") continue;
      const [px, py, pz] = [s.x, s.y, s.z];
      if (s.mode === "run") {
        s.x -= TROT * dt;
        s.run = 1;
        if (s.x <= LANDS + HOP) start(s, "hop");
      } else if (s.mode === "hop") {
        s.x -= TROT * dt;
        const u = clamp((LANDS + HOP - s.x) / HOP);
        s.z = mix(0, FLOOR, u) + 4 * 0.86 * u * (1 - u);
        s.pitch = mix(0.42, -0.36, u);
        s.air = 1;
        s.run = 0;
        if (u >= 1) {
          start(s, "in");
          s.vx = -TROT;
          s.z = FLOOR;
          s.air = 0;
          s.tallV -= 4;
          knock(0.012, 9);
        }
      } else if (s.mode === "in") {
        s.t += dt;
        s.pitch *= Math.exp(-dt * 22);
      } else if (s.mode === "script") followScript(s, dt);
      else flyOut(s, dt);
      feel(s, dt, (s.z - pz) / dt, Math.hypot(s.x - px, s.y - py));
    }

    for (let i = tufts.length - 1; i >= 0; i--) {
      const t = tufts[i]!;
      t.t += dt;
      if (t.t > t.life) tufts.splice(i, 1);
    }
  }

  /** What follows from the motion: squashing, ears, eyes, where it looks. */
  function feel(s: Sheep, dt: number, vz: number, moved: number) {
    s.walked += moved;
    // how squeezed it is between its neighbours
    let squeeze = 1;
    if (inBar(s)) {
      const side = (o: Sheep | undefined) => (o && inBar(o) ? Math.min(1, Math.abs(o.x - s.x) / ROOM) : 1);
      const left = s.i ? side(flock[s.i - 1]) : Math.min(1, ((s.x - FIRST) / ROOM) * 2 + 1);
      const right = s === last ? (s.t > POP ? 0.84 : 1) : side(flock[s.i + 1]);
      squeeze = (left + right) / 2;
    }
    s.squeeze += (squeeze - s.squeeze) * (1 - Math.exp(-dt * (squeeze < s.squeeze ? 200 : 40)));
    s.tallV += (((1 / s.squeeze - 1) * 0.95 - s.tall) * 900 - s.tallV * 13) * dt;
    s.tall = clamp(s.tall + s.tallV * dt, -0.42, 0.6);
    s.earV += ((clamp(-vz * 0.14, -0.9, 0.9) + s.run * 0.12 - s.ear) * 420 - s.earV * 11) * dt;
    s.ear += s.earV * dt;

    const tight = clamp((1 - s.squeeze) / 0.17);
    const settled = s.mode === "in" ? smooth(s.t, 0.1, 0.6) : 0;
    let look = Math.max(SQUEEZED[s.i]! * smooth(tight, 0.55, 1), GLANCE[s.i]! * settled);
    let nod = 0.3 * tight;
    // now and then one looks at you
    s.nextGlance -= dt;
    if (s.nextGlance < 0) {
      if (settled > 0.9) look = 1.42;
      if (s.nextGlance < -1.1) s.nextGlance = rand(3, 8);
    }
    const act = last.mode === "script" ? last.t : 0;
    if (s !== last && s.mode === "in") {
      // the back ones watch it land, and all of them see it coming
      if (act > 3.4 && act < 4.9) look = [0, 0, 0, 1.5, 1.95][s.i] || look;
      if (act > 6.05 && act < HIT + 0.06) look = [0.9, 1.2, 1.5, 1.7, 1.95][s.i]!;
    } else if (s === last && s.mode === "script") {
      const k = clock % 3.4;
      const waiting = act > WAIT - 0.02 && act < WAIT;
      if (act > 4.22 && (waiting ? k < 1.3 : act < 4.98)) [look, nod] = [1.42, 0.12];
      if (act > SIT && act < 4.1) [look, nod] = [0.32 * Math.sin(clock * 17), -0.1];
      if (act > PAW - 0.05 && act < HIT) nod = -0.55;
      if (act > HIT && act < POP) [look, nod] = [0, 0];
    } else if (s.mode === "burst") [look, nod] = [0, s.air * 0.25];
    const follow = 1 - Math.exp(-dt * 16);
    s.look += (look - s.look) * follow;
    s.nod += (nod - s.nod) * follow;

    const alarmed = s.mode === "burst" ? 1 : inBar(s) && inBar(last) && last.t > POP ? 1 - 0.7 * smooth(sinceDone, 0.6, 1.4) : 0;
    s.wide += (alarmed - s.wide) * follow;
    s.nextBlink -= dt;
    if (s.nextBlink < -0.12) s.nextBlink = rand(1.4, 4.5);
    s.blink = Math.exp(-(((s.nextBlink + 0.06) / 0.04) ** 2));
    if (s === last && act > HIT - 0.06 && act < POP) s.blink = 1; // eyes shut, pushing
  }

  // ---- drawing
  let woolCount = 0;
  let limbCount = 0;
  let headCount = 0;
  const feet = new Float32Array(COUNT * 4);
  const addWool = (turn: Quat, p: Vec3, boxy: number, size: Vec3, rest: Vec3, long: number, lumpy: number, seed: number, color: Vec3) =>
    woolRows.set([...turn, ...p, boxy, ...size, seed, ...rest, long, ...color, lumpy], woolCount++ * 20);
  const addLimb = (a: Vec3, ra: number, b: Vec3, rb: number, kind: number, side: Vec3) =>
    limbRows.set([...a, ra, ...b, rb, ...SKIN, kind, ...side, 0], limbCount++ * 16);
  const addHead = (turn: Quat, p: Vec3, kind: number, size: Vec3, shut: number, look: [number, number, number, number]) =>
    headRows.set([...turn, ...p, kind, ...size, shut, ...look], headCount++ * 16);

  function addSheep(s: Sheep) {
    const g = FLUFF[s.i]!;
    const h = 1 + s.tall;
    const jig = 1 / Math.sqrt(Math.max(0.4, h));
    const tight = clamp((1 - s.squeeze) / 0.17);
    const cx = s.squeeze * mix(1, jig, 0.8);
    const cy = mix(1 / Math.sqrt(s.squeeze), jig, 0.55);
    const phase = (s.walked * TAU) / 0.92;
    const bob = s.run * (1 - s.air);
    const turn = qmul(qaxis(0, 0, 1, s.yaw), qmul(qaxis(0, 1, 0, -s.pitch - 0.05 * Math.sin(phase * 2 + 0.6) * bob), qaxis(1, 0, 0, s.roll)));
    const middle = 0.265 + 0.365 * h * g;
    const at: Vec3 = [s.x, s.y, s.z + bob * 0.05 * Math.abs(Math.sin(phase)) - 0.1 * s.sit + middle];
    const on = (v: Vec3): Vec3 => {
      const r = rotate(turn, v);
      return [at[0] + r[0], at[1] + r[1], at[2] + r[2]];
    };
    const wide = cx + 0.2 * tight * (1 - s.air);
    const color = WOOL_COLOR[s.i]!;
    const seed = [0.13, 0.31, 0.57, 0.72, 0.91, 0.23][s.i]!;
    const body: Vec3 = [0.525 * g, 0.385 * g, 0.35 * g];
    addWool(turn, at, 2.25 + 1.5 * tight, [body[0] * wide, body[1] * cy, body[2] * h], body, 0.062, 0.115, seed, color);
    const wag = Math.sin(clock * TAU * (s.run > 0.2 ? 4 : 1.5) + s.i) * (0.25 + 0.35 * s.run);
    addWool(qmul(turn, qaxis(0, 0, 1, wag)), on([-0.525 * g * wide, 0, 0.03 * h]), 2, [0.105, 0.07, 0.07], [0.105, 0.07, 0.07], 0.045, 0.05, seed + 0.4, color);

    const headTurn = qmul(turn, qmul(qaxis(0, 0, 1, s.look), qaxis(0, 1, 0, -s.nod)));
    const stretch = 0.2 * tight + (s.mode === "in" ? 0.05 : 0) + (s.i && s.mode === "in" ? 0.07 : 0);
    const neck = on([0.445 * g * wide + 0.05, 0, 0.175 * h * g + stretch + 0.05]);
    const face = (v: Vec3): Vec3 => {
      const r = rotate(headTurn, v);
      return [neck[0] + r[0], neck[1] + r[1], neck[2] + r[2]];
    };
    addLimb(face([0.075, 0, 0.03]), 0.132, face([0.25, 0, -0.075]), 0.086, 1, rotate(headTurn, [0, 1, 0]));
    addWool(headTurn, face([0.012, 0, 0.15]), 2, [0.112, 0.128, 0.072], [0.115, 0.13, 0.075], 0.05, 0.07, seed + 0.2, color);
    for (const d of [1, -1]) {
      const tilt = qmul(headTurn, qmul(qaxis(0, 0, 1, d * 0.28), qaxis(1, 0, 0, -d * (0.28 - s.ear * 1.1))));
      const out = rotate(tilt, [0, d * 0.105, 0]);
      const root = face([0.012, d * 0.118, 0.07]);
      addHead(d > 0 ? tilt : qmul(tilt, qaxis(0, 0, 1, Math.PI)), [root[0] + out[0], root[1] + out[1], root[2] + out[2]], 0, [0.05, 0.118, 0.02], 0, [...SKIN, 1]);
      const eye = 0.06 * (1 + 0.3 * s.wide);
      addHead(headTurn, face([0.132, d * 0.103, 0.07]), 1, [eye, eye, eye], s.blink, [0.62 + 0.1 * Math.cos(s.look), d * 0.62, 0.08, 0.76 + 0.1 * s.wide]);
    }

    const across = rotate(turn, [0, 1, 0]);
    for (let k = 0; k < 4; k++) {
      const front = k < 2;
      const f1 = front ? 1 : -1;
      const side = k % 2 ? 1 : -1;
      const p = phase + (front === (k % 2 === 1) ? 0 : Math.PI) + (front ? 0 : 0.5);
      let swing = 0.72 * Math.sin(p) * s.run;
      let lift = 0.075 * Math.max(0, Math.cos(p)) * s.run;
      swing = mix(swing, (front ? 0.75 : -0.8) * (0.8 + 0.2 * Math.sin(clock * 9 + k)), s.air);
      swing = mix(swing, front ? 0.35 : 1.15, s.sit);
      if (s.kick > 1 && !front) {
        swing = mix(swing, -0.75 + 0.75 * Math.sin(clock * 52 + (side > 0 ? 0 : Math.PI)), s.kick - 1);
        lift = 0.02;
      } else if (s.kick > 0 && s.kick <= 1 && k === 0) {
        swing = 0.55 * Math.sin((clock * TAU) / 0.2) * s.kick;
        lift = 0.09 * Math.max(0, Math.cos((clock * TAU) / 0.2)) * s.kick;
      }
      const hip: Vec3 = [f1 * 0.225 * g * cx, side * 0.15 * g * cy, -0.17 * h * g];
      const long = Math.max(0.16, 0.23 + 0.195 * h * g - lift);
      const knee: Vec3 = [hip[0] + Math.sin(swing) * long * 0.5 + (front ? 0.02 + lift * 0.9 : 0.02 + lift * 0.9), hip[1], hip[2] - Math.cos(swing) * long * 0.52];
      const foot: Vec3 = [hip[0] + Math.sin(swing) * long, hip[1], hip[2] - Math.cos(swing) * long];
      addLimb(on(hip), 0.056, on(knee), 0.044, 0.2, across);
      addLimb(on(knee), 0.044, on(foot), 0.04, 0.45, across);
    }
  }

  function gather() {
    woolCount = limbCount = headCount = 0;
    flock.forEach((s, i) => {
      if (s.mode === "away") {
        feet.set([99, 0, 1, 0], i * 4);
        if (warm) addSheep(s); // far out of view, so there's one to get ready
        return;
      }
      addSheep(s);
      const over = Math.abs(s.x) < LONG + 0.2 && Math.abs(s.y) < 0.4;
      let weight = over ? smooth(s.z, 0.12, -0.12) : 0;
      let x = s.x;
      if (s.mode === "burst" && s.t < 9 && s.t > 0) {
        // the grass springs back up behind it
        x = s.from[0];
        weight = Math.max(0, Math.exp(-s.t * 4.5) * Math.cos(s.t * 11));
      }
      feet.set([x, 0, 0.5, weight], i * 4);
    });
    for (const t of tufts) {
      if (t.t < 0) continue;
      const slow = 2.6;
      const e = (1 - Math.exp(-slow * t.t)) / slow;
      const size = t.size * (1 - smooth(t.t, t.life - 0.3, t.life));
      if (size < 0.004) continue;
      const p: Vec3 = [
        t.p[0] + t.v[0] * e + 0.1 * Math.sin(t.t * 2.2 + t.sway) * Math.min(1, t.t),
        t.p[1] + t.v[1] * e,
        Math.max(0.03, t.p[2] + (t.v[2] + 0.62) * e - 0.62 * t.t),
      ];
      const turn = qaxis(...t.axis, t.spin * (1 - Math.exp(-t.t * 1.2)) + t.t * 0.4);
      addWool(turn, p, 2, [size * 0.95, size * 0.65, size * 0.5], [size * 0.95 + 0.012, size * 0.65, size * 0.5], size * 0.62, size * 0.32, t.sway, [0.95, 0.92, 0.85]);
    }
    if (woolCount) wool.fill(woolRows.subarray(0, woolCount * 20));
    if (limbCount) limbs.fill(limbRows.subarray(0, limbCount * 16));
    if (headCount) heads.fill(headRows.subarray(0, headCount * 16));

    // the fence rocks when it's knocked, and is leaned on by the last one in
    knocks = knocks.filter(([at, , fades]) => (clock - at) * fades < 6);
    let lean = 0;
    for (const [at, hard, fades] of knocks) lean -= hard * Math.exp(-(clock - at) * fades) * Math.sin((clock - at) * 34);
    if (last.mode === "script") lean += pulse(last.t, HIT + 0.1, POP, 0.08) * (0.03 * Math.sin((last.t - HIT) * 26 + 0.6) + 0.035);
    const q = qmul(qaxis(0, 0, 1, Math.PI / 2 + FENCE.turn), qaxis(1, 0, 0, lean));
    PLANKS.forEach(([c, half, turn, round, seed], i) => {
      const p = rotate(q, c);
      woodRows.set([...qmul(q, turn), FENCE.x + p[0], FENCE.y + p[1], p[2], round, ...half, seed], i * 12);
    });
    wood.fill(woodRows);
  }

  const lightMatrices = new Float32Array(LIGHTS.flat(2));
  const drawn = [pageShader, grassShader, woodShader, limbShader, headShader, woolShader];
  const SHELLS = 8;
  /**
   * Draws the first few things, or all of them, and says whether that was everything. The graphics chip gets each
   * material ready the first time it's drawn, which takes a moment, so it starts with one and adds one a frame.
   */
  function draw(parts = Infinity) {
    const next = () => parts-- > 0;
    gather();
    for (const s of drawn) {
      gl.useProgram(s.p);
      gl.uniform1i(s.at("uShadows"), 0);
      gl.uniformMatrix3fv(s.at("uLights"), false, lightMatrices);
      gl.uniform2f(s.at("uScreen"), canvas.width, canvas.height);
      gl.uniform1f(s.at("uNight"), smooth(night));
      if (s === pageShader) gl.uniform1i(s.at("uSmall"), 3);
      if (s === woolShader || s === woodShader) {
        gl.uniform1i(s.at("uLumps"), 1);
        gl.uniform1i(s.at("uCurls"), 2);
      }
      if (s === grassShader) {
        gl.uniform4fv(s.at("uFeet"), feet);
        gl.uniform1f(s.at("uTime"), clock);
      }
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, lumps);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, curls);
    gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // 1. what each light can see
    const show = (unit: number, texture: WebGLTexture | null) => {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    };
    for (const unit of [gl.TEXTURE0, gl.TEXTURE3]) show(unit, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer);
    gl.viewport(0, 0, tileW * TILES, tileH * TILES);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.2, 2);
    for (const s of drawn) {
      if (!next()) break;
      gl.useProgram(s.p);
      gl.uniform1i(s.at("uCasting"), 1);
      if (s === woolShader) gl.uniform1f(s.at("uShell"), 0.42);
      for (let i = 0; i < LIGHTS.length; i++) {
        // blades of grass are too fine to matter to the sky
        if (s === grassShader && i >= 1) break;
        gl.viewport((i % TILES) * tileW, Math.floor(i / TILES) * tileH, tileW, tileH);
        gl.uniformMatrix3fv(s.at("uLight"), false, lightMatrices.subarray(i * 9, i * 9 + 9));
        if (s === pageShader) page.draw(1, pageData.near);
        else if (s === grassShader) grass.draw(grassCount);
        else if (s === woodShader) wood.draw(PLANKS.length);
        else if (s === limbShader && limbCount) limbs.draw(limbCount);
        else if (s === headShader && headCount) heads.draw(headCount);
        else if (s === woolShader && woolCount) wool.draw(woolCount);
      }
      gl.uniform1i(s.at("uCasting"), 0);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);

    // 2. the small picture of the page's light
    show(gl.TEXTURE0, shadows);
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, smallBuffer);
    gl.viewport(0, 0, quarter(canvas.width), quarter(canvas.height));
    gl.clearColor(1, 0.5, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (next()) {
      gl.useProgram(pageShader.p);
      gl.uniform1i(pageShader.at("uAhead"), 1);
      page.draw();
      gl.uniform1i(pageShader.at("uAhead"), 0);
    }
    gl.enable(gl.DEPTH_TEST);

    // 3. the picture, from the front to the back, and the wool's loose ends last
    show(gl.TEXTURE3, small);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const drawWool = (shell: number) => {
      gl.useProgram(woolShader.p);
      gl.uniform1f(woolShader.at("uShell"), shell / SHELLS);
      if (woolCount) wool.draw(woolCount);
    };
    if (next()) drawWool(0);
    if (next() && limbCount) {
      gl.useProgram(limbShader.p);
      limbs.draw(limbCount);
    }
    if (next() && headCount) {
      gl.useProgram(headShader.p);
      heads.draw(headCount);
    }
    if (next()) {
      gl.useProgram(woodShader.p);
      wood.draw(PLANKS.length);
    }
    if (next()) {
      gl.useProgram(grassShader.p);
      grass.draw(grassCount);
    }
    if (next()) {
      gl.useProgram(pageShader.p);
      page.draw();
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (next()) for (let k = 1; k < SHELLS; k++) drawWool(k);
    gl.bindVertexArray(null);
    return parts >= 0;
  }

  // ---- the loop: runs while there's something to see, sleeps when there isn't
  let frame = 0;
  let before = 0;
  let onScreen = true;
  let gone = false;
  let warm = still ? 0 : 1; // how much of the picture it has got ready, then 0
  let drawing: WebGLSync | null = null; // tells when the last part is done

  // a slow device gets a softer picture rather than a slow one, unless softer turns out to be no quicker
  const sharpest = sharpness;
  const softest = Math.min(sharpest, 0.85);
  const gaps: number[] = [];
  let atFirst = 0;
  let tried = false;
  function keepPace(gap: number) {
    if (tried || gaps.push(gap) < 12) return;
    const usual = gaps.sort((a, b) => a - b)[6]!;
    gaps.length = 0;
    if (usual < 0.02) return;
    if (sharpness === sharpest) atFirst = usual;
    if (sharpness > softest) sharpness = Math.max(softest, sharpness * 0.75);
    else {
      tried = true;
      if (usual > atFirst * 0.8) sharpness = sharpest;
    }
    place();
  }

  const busy = () => {
    if (!onScreen || gone || still) return false;
    if (night !== wantNight || tufts.length || knocks.length) return true;
    if (sinceDone > 8) return false; // finished, and nobody has moved on
    return value > 0 || flock.some((s) => s.mode !== "away");
  };
  function tick(now: number) {
    frame = 0;
    if (warm) {
      before = now;
      if (!drawing || gl.getSyncParameter(drawing, gl.SYNC_STATUS) === gl.SIGNALED) {
        if (draw(warm++)) {
          warm = 0;
          canvas.style.opacity = "1";
        }
        gl.deleteSync(drawing);
        drawing = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
      }
      if (warm || busy()) frame = requestAnimationFrame(tick);
      return;
    }
    const gap = Math.min((now - before) / 1000, 0.05);
    before = now;
    if (gap > 0) {
      keepPace(gap);
      const steps = Math.max(1, Math.ceil(gap * 300));
      for (let i = 0; i < steps; i++) step(gap / steps);
    }
    draw();
    if (busy()) frame = requestAnimationFrame(tick);
  }
  function wake() {
    if (frame || gone || !onScreen || still) return;
    before = performance.now();
    frame = requestAnimationFrame(tick);
  }

  /** Reduced motion: everyone is simply in their place. */
  function settle() {
    night = wantNight;
    flock.forEach((s, i) => {
      Object.assign(s, newSheep(i), { nextBlink: 9, nextGlance: 9 });
      if (value < SETS_OFF[i]! || (i === COUNT - 1 && value < 100)) return;
      if (i === COUNT - 1) Object.assign(s, { mode: "script", t: POP + 1, x: forcing(2), z: FLOOR });
      else Object.assign(s, { mode: "in", t: 9, x: FIRST + ROOM * i, z: FLOOR });
    });
    const full = last.mode !== "away";
    if (full && sinceDone < 0) onDone?.();
    sinceDone = full ? 1 : -1;
    for (let i = 0; i < 700; i++) {
      queue(1 / 300);
      for (const s of flock) if (s.mode !== "away") feel(s, 1 / 300, 0, 0);
    }
    for (const s of flock) Object.assign(s, { run: 0, blink: 0 });
    draw();
  }

  const resize = new ResizeObserver(() => {
    place();
    if (!frame) draw();
  });
  resize.observe(element);
  const watch = new IntersectionObserver(([entry]) => {
    onScreen = entry?.isIntersecting ?? true;
    if (busy()) wake();
  });
  watch.observe(element);
  element.appendChild(canvas);
  place();
  if (still) draw();
  else frame = requestAnimationFrame(tick);

  return {
    set(to) {
      const next = clamp(to, 0, 100);
      if (next < value && !still) burst();
      value = next;
      if (still) settle();
      else wake();
    },
    setDark(dark) {
      wantNight = dark ? 1 : 0;
      if (still) settle();
      else wake();
    },
    destroy() {
      gone = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      watch.disconnect();
    },
  };
}
