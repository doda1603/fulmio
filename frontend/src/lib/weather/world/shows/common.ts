// Shared GLSL of the nature shows (WebGL2). The unit is the image height: p.y = 0 at the bottom,
// 1 at the top, p.x = 0 in the middle. On a phone p.x only reaches to about ±0.23, so what
// matters sits in the middle of the image.

export const SHOW_HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 outColor;

uniform vec2 uRes;
uniform float uTime;
/** Way through the page: uScroll 0–1, uTravel in screen heights */
uniform float uScroll;
uniform float uTravel;
uniform float uDay;
uniform float uDusk;
uniform float uSunUp;
uniform float uMoonPhase;
uniform float uWind;
uniform float uAmount;
uniform float uTemp;
uniform float uGold;
uniform float uRainbow;
uniform float uSeason;
uniform float uSeed;
uniform float uFlash;
uniform float uFlashX;
uniform float uCalm;
uniform vec3 uSkyTop;
uniform vec3 uSkyMid;
uniform vec3 uSkyLow;
uniform vec3 uSunColor;
uniform vec3 uGlow;
uniform vec3 uFloor;
uniform vec3 uTone;
/** Open outlooks: top and bottom, measured from the top in image heights */
uniform vec4 uOpen;
uniform float uAlpha;
uniform sampler2D uNoise;

float px;
float halfW;

float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
vec2 hash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
float n2(vec2 x) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoise, (i + f + 0.5) / 256.0, 0.0).r;
}
/** Noise in space: red and green of the texture are shifted by one layer */
float n3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = i.xy + vec2(37.0, 17.0) * i.z + f.xy;
  vec2 rg = textureLod(uNoise, (uv + 0.5) / 256.0, 0.0).yx;
  return mix(rg.x, rg.y, f.z);
}
const mat2 ROT = mat2(0.8, 0.6, -0.6, 0.8);
float fbm(vec2 p, int octaves) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < octaves; i++) {
    s += a * n2(p);
    n += a;
    a *= 0.5;
    p = ROT * p * 2.03 + 17.3;
  }
  return s / n;
}
float fbm3(vec3 p, int octaves) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < octaves; i++) {
    s += a * n3(p);
    n += a;
    a *= 0.5;
    p = p * 2.03 + vec3(3.1, 7.7, 1.3);
  }
  return s / n;
}
float line(float d, float w) { return smoothstep(w + px, w - px, d); }
float tri(float x) { return abs(fract(x) - 0.5) * 2.0; }

/** Rock made of slanted faces: slope and height on a triangle grid */
vec3 facet(vec2 p) {
  vec2 g = vec2(p.x - p.y * 0.57735, p.y * 1.1547);
  vec2 i = floor(g);
  vec2 f = g - i;
  float a = textureLod(uNoise, (i + 0.5) / 256.0, 0.0).r;
  float b = textureLod(uNoise, (i + vec2(1.5, 0.5)) / 256.0, 0.0).r;
  float d = textureLod(uNoise, (i + vec2(0.5, 1.5)) / 256.0, 0.0).r;
  float e = textureLod(uNoise, (i + 1.5) / 256.0, 0.0).r;
  if (f.x + f.y < 1.0) return vec3(b - a, d - a, a + (b - a) * f.x + (d - a) * f.y);
  return vec3(e - d, e - b, e + (d - e) * (1.0 - f.x) + (b - e) * (1.0 - f.y));
}

/** Slope of a rock wall made of faces in three sizes */
vec2 rockSlope(vec2 q) {
  return facet(q).xy * 0.55 + facet(q * 2.3 + 5.0).xy * 0.42 + facet(q * 5.3 + 9.0).xy * 0.34;
}
/** Halo of rays around the sun, all the way round without a seam */
float sunRays(vec2 d, float t) {
  vec2 u = normalize(d + 0.00001);
  return n2(u * 4.3 + vec2(40.0, 11.0 + t * 0.09)) * n2(u * 9.7 + vec2(90.0 - t * 0.06, 7.0));
}
/** Dither pattern against banding when marching through a volume; it jumps every frame, the eye averages it out */
float dither() {
  float still = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return fract(still + 0.61803 * floor(uTime * 30.0));
}
/** In the outlooks between the cards the middle of the image counts, only at the end of the page the bottom edge */
float lift(float by) { return by * (1.0 - smoothstep(0.45, 1.0, uScroll)); }
float seg(vec2 p, vec2 a, vec2 b, float r0, float r1) {
  vec2 ab = b - a;
  float h = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
  return length(p - a - ab * h) - mix(r0, r1, h);
}

float stars(vec2 p, float scale, float t) {
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec2 r = hash22(id + uSeed);
  float size = pow(r.x, 14.0);
  vec2 f = fract(g) - 0.5 - (r - 0.5) * 0.6;
  float d = length(f) / scale / px;
  float twinkle = 0.7 + 0.3 * sin(t * (1.0 + r.y * 3.0) + r.x * 40.0);
  return (exp(-d * d * 0.5) * (0.22 + size * 1.7) + exp(-d * 0.45) * size * 0.4) * twinkle * step(0.55, r.y + size);
}

/** Moon with phase, returns: color and coverage of the disc */
vec4 moonDisc(vec2 p, vec2 at, float radius) {
  vec2 m = (p - at) / radius;
  float r = length(m);
  if (r > 1.1) return vec4(0.0);
  float z = sqrt(max(0.0, 1.0 - r * r));
  float a = uMoonPhase * 6.28318;
  float lit = smoothstep(-0.06, 0.16, dot(vec3(m, z), vec3(sin(a), 0.0, -cos(a))));
  vec3 face = mix(vec3(0.72, 0.77, 0.9), vec3(1.0, 0.99, 0.95), smoothstep(0.34, 0.62, fbm(m * 1.7 + 6.0, 4)));
  return vec4(face, smoothstep(1.0 + px / radius, 1.0 - px / radius, r) * lit);
}

float conifer(vec2 q, float h, float w, float phase) {
  float t = q.y / h;
  if (t < 0.0 || t > 1.02) return 0.0;
  float saw = fract(t * 8.0 + phase);
  float width = w * pow(1.0 - t, 0.9) * (1.0 - 0.45 * saw) + 0.0004;
  return max(smoothstep(px, -px, abs(q.x) - width) * step(0.05, t), smoothstep(px, -px, abs(q.x) - w * 0.08) * step(t, 0.1));
}

float rainLines(vec2 p, float amount) {
  float sum = 0.0;
  for (float k = 0.0; k < 3.0; k += 1.0) {
    float scale = 1.0 + k * 0.75;
    vec2 q = p * scale;
    q.x += q.y * uWind * 0.42;
    q *= vec2(30.0, 2.0);
    float col = floor(q.x);
    q.y += uTime * (3.2 + hash11(col + k * 31.0) * 1.7) + hash11(col * 1.7 + k) * 17.0;
    vec2 r = hash22(vec2(col, floor(q.y)) + k * 57.0);
    float len = 0.2 + 0.32 * r.y;
    vec2 f = vec2(fract(q.x) - 0.2 - 0.6 * r.x, fract(q.y));
    sum += smoothstep(0.055, 0.0, abs(f.x)) * smoothstep(0.0, 0.06, f.y) * smoothstep(len, len * 0.35, f.y)
      * step(r.x, 0.12 + amount * 0.6) / scale;
  }
  return sum;
}

float flakes(vec2 p, float amount, float speed) {
  float sum = 0.0;
  for (float k = 0.0; k < 5.0; k += 1.0) {
    float scale = 4.2 + k * 3.8;
    vec2 q = p * scale;
    float fall = uTime * speed * (0.9 + k * 0.12);
    q.y += fall;
    q.x += -uWind * fall * 0.85 + sin(uTime * 0.5 + q.y * 0.55 + k) * 0.3;
    vec2 r = hash22(floor(q) + k * 71.0);
    vec2 f = fract(q) - 0.5 - (r - 0.5) * 0.62;
    float radius = (0.045 + 0.06 * r.y) * (1.0 - k * 0.07);
    float soft = k < 1.0 ? 0.1 : 0.035;
    sum += smoothstep(radius + soft, radius * 0.35, length(f)) * step(r.x, 0.18 + amount * 0.6) * (k < 1.0 ? 0.5 : 0.9);
  }
  return min(sum, 1.0);
}

vec3 scene(vec2 p);
`;

/**
 * Behind cards and text the scene is darkened: the luminance stays below
 * `DIM_CAP`, there it can carry white text. In the open outlooks it shines at full strength.
 * `dimmed` in shows.ts computes the same for the contrast test.
 */
export const DIM_CAP = 0.115;
export const DIM_TONE = 0.28;

export const SHOW_MAIN = `
float window(vec2 w, float t) {
  float soft = min(0.13, max(0.001, (w.y - w.x) * 0.34));
  return smoothstep(w.x, w.x + soft, t) * smoothstep(w.y, w.y - soft, t);
}

void main() {
  px = 1.0 / uRes.y;
  halfW = 0.5 * uRes.x / uRes.y;
  vec2 p = vec2((gl_FragCoord.x - 0.5 * uRes.x), gl_FragCoord.y) / uRes.y;
  vec3 c = clamp(scene(p), 0.0, 1.0);

  // At the end of the page the ground of the scene blends into the footer
  float ground = smoothstep(0.82, 1.0, uScroll);
  c = mix(c, uFloor, ground * smoothstep(0.075, 0.0, p.y));

  float open = max(window(uOpen.xy, 1.0 - p.y), window(uOpen.zw, 1.0 - p.y));
  float lum = dot(c * c, vec3(0.2126, 0.7152, 0.0722));
  float k = ${DIM_CAP.toFixed(4)} * (1.0 - exp(-lum / ${DIM_CAP.toFixed(4)})) / max(lum, 0.0001);
  vec3 dim = mix(c * sqrt(k), uTone, ${DIM_TONE.toFixed(2)});
  c = mix(dim, c, open);

  float grain = hash22(gl_FragCoord.xy + fract(uTime) * 61.0).x - 0.5;
  c += grain * 0.016;
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0) * uAlpha;
}
`;
