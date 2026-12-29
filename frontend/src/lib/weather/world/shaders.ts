// GLSL of the weather landscape (WebGL2). Two passes: clouds small into a texture, then the
// image. The unit is the sky height: p.y = 0 is the waterline, 1 the top edge of the image,
// negative is the water. p.x = 0 is the middle of the image.

export const VERTEX = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform vec2 uRes;
uniform float uTime;
uniform float uHorizonPx;
uniform float uUnitPx;
uniform float uHalfW;
uniform vec2 uWind;
uniform vec2 uSun;
uniform vec2 uMoon;
uniform float uCloud;
uniform float uStorm;
uniform float uRain;
uniform float uSnow;
uniform float uFog;
uniform float uFlash;
uniform float uFlashX;
uniform float uDay;
uniform vec3 uSunColor;
uniform vec3 uGlow;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform sampler2D uNoise;

float vnoise(vec2 x) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return textureLod(uNoise, (i + f + 0.5) / 256.0, 0.0).r;
}
float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
vec2 hash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
const mat2 ROT = mat2(0.8, 0.6, -0.6, 0.8);
float fbm(vec2 p, int octaves) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < octaves; i++) {
    s += a * vnoise(p);
    n += a;
    a *= 0.5;
    p = ROT * p * 2.03 + 17.3;
  }
  return s / n;
}
`;

/** Clouds: billows at the horizon and a cover that comes toward us higher up */
export const CLOUD_FRAGMENT = `${COMMON}
out vec4 outColor;

// Piled-up billows: noise made of round caps instead of even haze
float billow(vec2 p, int octaves) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < octaves; i++) {
    float v = abs(vnoise(p) * 2.0 - 1.0);
    s += a * (1.0 - v * v);
    n += a;
    a *= 0.5;
    p = ROT * p * 2.07 + 11.9;
  }
  return s / n;
}

float density(vec2 p, float cover, float t) {
  // Perspective: small and dense at the horizon, large above us
  float persp = 1.0 / (p.y * 0.85 + 0.34);
  vec2 q = vec2(p.x * persp, persp * 1.35);
  q += vec2(-uWind.x * t * 0.02, t * 0.004);
  vec2 warp = vec2(fbm(q * 1.3 + 3.1, 3), fbm(q * 1.3 + 9.7, 3)) - 0.5;
  float base = fbm(q * vec2(0.9, 1.5) + warp * 0.9, 5);
  float puffs = billow(q * vec2(2.1, 3.0) + warp * 0.6, 4);
  float d = base * 0.58 + puffs * 0.42;
  float threshold = 0.79 - 0.23 * cover - 0.26 * cover * cover * cover;
  return smoothstep(threshold, threshold + mix(0.13, 0.34, cover * cover), d);
}

void main() {
  vec2 p = vec2((gl_FragCoord.x - 0.5 * uRes.x) / uUnitPx, gl_FragCoord.y / uUnitPx);
  float cover = clamp(uCloud, 0.0, 1.0);
  if (cover < 0.02) { outColor = vec4(0.0); return; }
  float t = uTime;
  float d = density(p, cover, t);
  if (d < 0.004) { outColor = vec4(0.0); return; }

  // Light: two steps toward the sun, the denser the way, the darker
  vec2 light = uDay > 0.02 ? uSun : uMoon;
  vec2 dir = normalize(light - p + vec2(0.0001, 0.12));
  float d1 = density(p + dir * 0.055, cover, t);
  float d2 = density(p + dir * 0.14, cover, t);
  float shadow = clamp(d1 * 0.62 + d2 * 0.38, 0.0, 1.0);
  float lit = exp(-shadow * 1.75);
  lit = mix(lit, lit * 0.6 + 0.12, cover * cover);
  // The edge glows where the sun is behind it
  float near = exp(-length(p - light) * 2.4);
  float rim = (1.0 - d) * near * 1.3;

  vec3 col = mix(uCloudShade, uCloudLit, clamp(lit * 1.25, 0.0, 1.0));
  col += uSunColor * rim * 0.55;
  col += uGlow * near * 0.18 * (1.0 - d * 0.6);
  // Solid cover: dark bellies and light gaps, stretched in the direction of drift
  float persp = 1.0 / (p.y * 0.85 + 0.3);
  vec2 roll = vec2(p.x * persp * 1.1 - uWind.x * t * 0.018, persp * 2.6 + t * 0.003);
  roll += (vec2(fbm(roll * 1.1 + 7.0, 3), fbm(roll * 1.1 + 23.0, 3)) - 0.5) * 1.4;
  float belly = smoothstep(0.32, 0.68, fbm(roll, 4));
  float deck = cover * cover * cover;
  col = mix(col, mix(uCloudShade, uCloudLit, belly * 0.95), deck * 0.72);
  col = mix(col, uGlow, deck * smoothstep(0.62, 0.95, belly) * exp(-p.y * 2.6) * 0.5);
  col *= 1.0 - deck * (0.12 * uRain + 0.22 * uStorm) * (1.0 - belly);
  // Sheet lightning from inside
  float cell = exp(-pow((p.x - uFlashX) * 1.6, 2.0) - pow((p.y - 0.75) * 1.5, 2.0));
  col += vec3(0.86, 0.84, 1.0) * uFlash * (0.06 + cell * 0.6) * (0.3 + 0.7 * lit);

  float alpha = d * smoothstep(0.0, mix(0.14, 0.34, cover * cover), p.y);
  alpha *= mix(0.94, 1.0, cover);
  outColor = vec4(col * alpha, alpha);
}
`;

export const SCENE_FRAGMENT = `${COMMON}
out vec4 outColor;

uniform sampler2D uClouds;
uniform sampler2D uRidges;
uniform sampler2D uRidgesNext;
uniform float uRidgeMix;
uniform float uRidgeHalf;
uniform sampler2D uDigits;
uniform vec4 uDigitRect;
uniform float uDigitAlpha;
uniform float uDigitRise;
uniform float uGrow;
uniform vec3 uSkyTop;
uniform vec3 uSkyMid;
uniform vec3 uSkyHorizon;
uniform vec3 uMountainFar;
uniform vec3 uMountainNear;
uniform vec3 uShore;
uniform vec3 uSnowColor;
uniform vec3 uWater;
uniform vec3 uDeep;
uniform vec3 uDigitTop;
uniform vec3 uDigitBottom;
uniform float uStars;
uniform float uMoonPhase;
uniform float uMoonLight;
uniform float uRainbow;
uniform float uSnowCover;
uniform vec4 uSnowLine;
uniform float uTrees;
uniform float uRock;
uniform float uWarmNight;
uniform float uCalm;
uniform float uSplitPx;
uniform float uSeed;

float px;

float ridge(int layer, float x) {
  float u = clamp(0.5 + 0.5 * x / uRidgeHalf, 0.002, 0.998);
  float v = 0.5;
  vec4 a = textureLod(uRidges, vec2(u, v), 0.0);
  vec4 b = textureLod(uRidgesNext, vec2(u, v), 0.0);
  float t = clamp(uRidgeMix * 1.6 - float(layer) * 0.2, 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t);
  return mix(a[layer], b[layer], t);
}

/** Rock made of slanted faces: random heights on a triangle grid, returns the slope */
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

vec4 cloudAt(vec2 p) {
  vec2 uv = vec2(0.5 + p.x / (2.0 * uHalfW), p.y / 1.16);
  return texture(uClouds, clamp(uv, 0.001, 0.999));
}

vec3 skyBase(vec2 p) {
  float y = max(p.y, 0.0);
  vec3 c = mix(uSkyHorizon, uSkyMid, smoothstep(-0.05, 0.46, y));
  c = mix(c, uSkyTop, smoothstep(0.32, 1.12, y));
  // The sunset glow sits where the sun is, it gets cooler on the opposite side
  float side = abs(p.x - uSun.x) / max(uHalfW, 0.6);
  float low = 1.0 - smoothstep(0.0, 0.34, abs(uSun.y));
  c = mix(c, mix(uSkyMid, uSkyTop, 0.25), low * smoothstep(0.35, 1.9, side) * (1.0 - smoothstep(0.0, 0.5, y)) * 0.55);
  return c;
}

float starField(vec2 p, float scale, float t) {
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec2 r = hash22(id + uSeed);
  float size = pow(r.x, 14.0);
  vec2 f = fract(g) - 0.5 - (r - 0.5) * 0.6;
  float d = length(f) / scale / px;
  float twinkle = 0.72 + 0.28 * sin(t * (1.0 + r.y * 3.0) + r.x * 40.0);
  return (exp(-d * d * 0.55) * (0.25 + size * 1.6) + exp(-d * 0.5) * size * 0.35) * twinkle * step(0.55, r.y + size);
}

vec3 celestial(vec2 p, vec3 c, float cloudA) {
  float clear = 1.0 - cloudA;
  // Stars and Milky Way
  if (uStars > 0.01) {
    float s = starField(p, 26.0, uTime) + starField(p + 3.7, 48.0, uTime * 1.3) * 0.55;
    float band = exp(-pow((p.y - 0.62 - p.x * 0.42) * 3.4, 2.0));
    float dust = fbm(p * 4.5 + 20.0, 4);
    c += vec3(0.45, 0.5, 0.85) * band * smoothstep(0.35, 0.85, dust) * 0.3 * uStars * clear;
    c += vec3(0.9, 0.94, 1.0) * s * uStars * smoothstep(0.02, 0.4, p.y) * clear;
    // A shooting star every few seconds
    float slot = floor(uTime / 9.0);
    float when = fract(uTime / 9.0) * 9.0;
    if (when < 0.9 && hash11(slot + uSeed) > 0.45) {
      vec2 from = vec2((hash11(slot * 3.1) - 0.5) * uHalfW * 1.4, 0.72 + 0.3 * hash11(slot * 1.7));
      vec2 dir = normalize(vec2(hash11(slot * 5.3) - 0.5, -0.42));
      vec2 head = from + dir * when * 0.62;
      vec2 rel = p - head;
      float along = dot(rel, -dir);
      float across = abs(dot(rel, vec2(-dir.y, dir.x)));
      float trail = smoothstep(0.24, 0.0, along) * step(0.0, along) * exp(-across / (px * 1.4));
      c += vec3(0.95, 0.97, 1.0) * trail * sin(when / 0.9 * 3.1416) * uStars * clear;
    }
  }

  // Moon with phase
  if (uMoonLight > 0.01) {
    vec2 m = (p - uMoon) / 0.062;
    float r = length(m);
    c += vec3(0.55, 0.66, 1.0) * exp(-r * 0.52) * 0.34 * uMoonLight;
    if (r < 1.1) {
      float z = sqrt(max(0.0, 1.0 - r * r));
      float a = uMoonPhase * 6.28318;
      vec3 n = vec3(m, z);
      float lit = smoothstep(-0.06, 0.16, dot(n, vec3(sin(a), 0.0, -cos(a))));
      float maria = fbm(m * 1.7 + 6.0, 4);
      vec3 face = mix(vec3(0.72, 0.77, 0.9), vec3(1.0, 0.99, 0.95), smoothstep(0.34, 0.62, maria));
      float edge = smoothstep(1.0 + px / 0.062, 1.0 - px / 0.062, r);
      vec3 dark = mix(c, vec3(0.16, 0.2, 0.36), 0.35);
      c = mix(c, mix(dark, face, lit), edge * uMoonLight * (1.0 - cloudA * 0.85));
    }
  }

  // Sun: disc, narrow and wide glow
  float up = smoothstep(-0.16, 0.02, uSun.y);
  float veil = 1.0 - cloudA * 0.82;
  float d = length(p - uSun);
  float strength = up * (1.0 - 0.92 * smoothstep(0.6, 1.0, uCloud));
  float wide = exp(-d * 2.7) * 0.5 * up * (1.0 - 0.7 * uCloud);
  c = mix(c, max(c, uGlow), clamp(wide, 0.0, 1.0));
  float angle = atan(p.y - uSun.y, p.x - uSun.x);
  float rays = vnoise(vec2(angle * 5.0 + 40.0, uTime * 0.11)) * vnoise(vec2(angle * 11.0 + 90.0, 7.0 - uTime * 0.07));
  float halo = exp(-d * 8.5) * 0.85 + exp(-d * 4.0) * rays * 0.9;
  c = mix(c, mix(uGlow, uSunColor, 0.65), clamp(halo * strength * veil, 0.0, 1.0));
  float disc = smoothstep(0.056, 0.036, d);
  c = mix(c, mix(uSunColor, vec3(1.0, 0.995, 0.95), 0.75), disc * strength * veil);

  if (uRainbow > 0.01) {
    vec2 center = vec2(-uSun.x * 0.7, -0.32);
    float r = (length(p - center) - 0.98) / 0.085;
    if (r > -0.4 && r < 1.4) {
      vec3 bow = clamp(vec3(1.4 - abs(r - 0.95) * 3.0, 1.35 - abs(r - 0.5) * 3.0, 1.3 - abs(r - 0.08) * 3.0), 0.0, 1.0);
      c += bow * uRainbow * 0.42 * smoothstep(-0.4, 0.1, r) * smoothstep(1.4, 0.9, r) * smoothstep(0.0, 0.25, p.y);
    }
  }
  return c;
}

float conifer(vec2 q, float h, float w, float phase) {
  float t = q.y / h;
  if (t < 0.0 || t > 1.02) return 0.0;
  float tiers = 6.0;
  float saw = fract(t * tiers + phase);
  float width = w * pow(1.0 - t, 0.85) * (1.0 - 0.42 * saw) + 0.0004;
  float crown = smoothstep(px, -px, abs(q.x) - width) * step(0.08, t);
  float trunk = smoothstep(px, -px, abs(q.x) - w * 0.09) * step(t, 0.12);
  return max(crown, trunk);
}

float roundTree(vec2 q, float h, float w, float phase) {
  float t = q.y / h;
  if (t < 0.0 || t > 1.1) return 0.0;
  float trunk = smoothstep(px, -px, abs(q.x) - w * 0.07) * step(t, 0.5);
  vec2 c = vec2(q.x / (w * 1.05), (t - 0.66) / 0.36);
  float lump = 0.12 * sin(atan(c.y, c.x) * 7.0 + phase * 6.0) + 0.06 * sin(atan(c.y, c.x) * 13.0 + phase * 9.0);
  float crown = smoothstep(1.0 + px / w, 1.0 - px / w, length(c) - lump);
  return max(trunk, crown);
}

float palm(vec2 q, float h, float phase) {
  float t = q.y / h;
  if (t < 0.0 || t > 1.4) return 0.0;
  float lean = (phase - 0.5) * 0.3 * h * t * t;
  float trunk = smoothstep(px, -px, abs(q.x - lean) - h * 0.022 * (1.2 - 0.5 * t)) * step(t, 1.0);
  vec2 c = q - vec2((phase - 0.5) * 0.3 * h, h);
  float leaves = 0.0;
  for (int i = 0; i < 7; i++) {
    float a = -0.35 + float(i) * 0.64 + phase * 0.3;
    vec2 d = vec2(cos(a), sin(a));
    float along = dot(c, d) / (h * 0.42);
    if (along < 0.0 || along > 1.0) continue;
    float bend = -along * along * h * 0.2;
    float across = c.y - (d.y * along * h * 0.42 + bend);
    leaves = max(leaves, smoothstep(px, -px, abs(across) - h * 0.045 * (1.0 - along) * (0.6 + 0.4 * abs(sin(along * 26.0)))));
  }
  return max(trunk, leaves);
}

float shoreHeight(float x) {
  float n = x / uHalfW;
  float left = smoothstep(-0.3, -1.0, n);
  float right = smoothstep(0.38, 1.0, n);
  float rough = vnoise(vec2(x * 9.0 + uSeed, 3.0)) - 0.5;
  return left * 0.05 + right * 0.034 + (left + right) * rough * 0.014 - 0.004;
}

/** Trees on the shore: coverage, plus how high up in the tree (for the snow) */
vec2 treesAt(vec2 p, float cell, float size, float row) {
  vec2 best = vec2(0.0);
  float base = floor(p.x / cell);
  for (float k = -1.0; k <= 1.0; k += 1.0) {
    float id = base + k;
    float r = hash11(id * 1.37 + row * 91.0 + uSeed);
    float r2 = hash11(id * 2.91 + row * 17.0 + uSeed);
    float x = (id + 0.5 + (r - 0.5) * 0.7) * cell;
    float ground = shoreHeight(x);
    if (ground < 0.006 || r2 < 0.16 || abs(x - uHalfW * 0.74) < 0.066) continue;
    float h = size * (0.5 + 0.75 * r2) * smoothstep(0.0, 0.03, ground);
    vec2 q = p - vec2(x, ground - 0.004);
    float t = clamp(q.y / h, 0.0, 1.0);
    q.x -= (uWind.x * 0.05 + sin(uTime * (1.1 + r) + r * 30.0) * 0.012 * (0.25 + abs(uWind.x)) * uCalm) * t * t * h * 4.0;
    float a = uTrees < 0.5 ? conifer(q, h, h * 0.23, r) : uTrees < 1.5 ? roundTree(q, h * 0.85, h * 0.3, r) : palm(q, h * 0.95, r);
    if (a > best.x) best = vec2(a, t);
  }
  return best;
}

/** Everything above the water at point p; the water reflects using the same function */
vec3 world(vec2 p) {
  vec4 cloud = p.y < 1.16 ? cloudAt(p) : vec4(0.0);
  vec3 c = skyBase(p);
  c = celestial(p, c, cloud.a);
  c = c * (1.0 - cloud.a) + cloud.rgb;
  c += vec3(0.7, 0.72, 0.95) * uFlash * 0.1;

  // The number stands between sky and mountains
  vec2 size = uDigitRect.zw - uDigitRect.xy;
  vec2 duv = (p - uDigitRect.xy - vec2(0.0, uDigitRise)) / size;
  if (uDigitAlpha > 0.001 && duv.x > -0.25 && duv.x < 1.25 && duv.y > -0.35 && duv.y < 1.35) {
    vec2 tuv = vec2(duv.x, 1.0 - duv.y);
    float halo = textureLod(uDigits, clamp(tuv, 0.001, 0.999), 5.2).a;
    halo *= smoothstep(-0.25, 0.05, duv.x) * smoothstep(1.25, 0.95, duv.x);
    halo *= smoothstep(-0.35, 0.05, duv.y) * smoothstep(1.35, 0.95, duv.y);
    c = mix(c, mix(uSkyMid, uSkyTop, 0.45), halo * 0.55 * uDigitAlpha * uDay);
    c += uGlow * halo * 0.2 * uDigitAlpha * (1.0 - uDay);
    float a = duv.x > 0.0 && duv.x < 1.0 && duv.y > 0.0 && duv.y < 1.0 ? textureLod(uDigits, tuv, 0.0).a : 0.0;
    float ramp = smoothstep(0.05, 0.85, duv.y);
    vec3 ink = mix(uDigitBottom, uDigitTop, ramp);
    ink += uSunColor * exp(-length(p - uSun) * 3.2) * 0.16;
    // Wisps of cloud drift past in front of the number
    float wisp = cloud.a * smoothstep(0.52, 0.86, vnoise(p * vec2(3.2, 6.5) + vec2(-uWind.x * uTime * 0.05 - uTime * 0.012, 4.0)));
    ink = mix(ink, cloud.rgb / max(cloud.a, 0.2), wisp * 0.4 * (1.0 - ramp));
    c = mix(c, ink, a * uDigitAlpha);
  }

  if (uFog > 0.01) {
    float haze = uFog * exp(-p.y * 2.2) * 0.55;
    c = mix(c, uSkyHorizon, haze);
  }

  // Mountains from far to near, each layer with haze at its foot
  vec3 mist = mix(uSkyHorizon, uSkyMid, 0.22);
  float towardSun = sign(uSun.x - p.x);
  for (int i = 0; i < 4; i++) {
    float f = float(i) / 3.0;
    float h = ridge(i, p.x);
    h *= uGrow;
    // Rock is jagged, treetops stand on wooded ridges
    float rough = (vnoise(vec2(p.x * 70.0 + float(i) * 13.0, uSeed)) - 0.5) * 0.0055 * (0.4 + f);
    float tip = abs(fract(p.x * mix(95.0, 62.0, f)) - 0.5) * 2.0;
    rough += tip * vnoise(vec2(p.x * 40.0, float(i) * 7.0)) * 0.0085 * f * (1.0 - uRock) * (1.0 - smoothstep(0.3, 0.4, h));
    h += rough * smoothstep(0.01, 0.06, h);
    float cover = smoothstep(-px, px, h - p.y);
    if (cover < 0.001) continue;
    float below = h - p.y;
    float detail = 1.0 - f * 0.35;
    // Slopes made of slanted faces, large and small on top of each other; the light comes from the sun
    float scale = (9.0 + f * 5.0) * mix(1.25, 1.0, uRock);
    vec2 q = vec2(p.x * 1.15, below * 0.86) * scale + float(i) * 19.0;
    vec3 big = facet(q);
    vec3 small = facet(q * mix(4.4, 2.7, uRock) + 5.0);
    vec2 slope = big.xy * mix(0.34, 0.75, uRock) + small.xy * mix(0.3, 0.4, uRock);
    float n1 = big.z * 0.7 + small.z * 0.3;
    float relief = clamp(dot(slope, vec2(-towardSun, -0.55)) * 1.15, -1.0, 1.0) * detail;
    vec3 rock = mix(uMountainFar, uMountainNear, pow(f, 0.85));
    float light = uDay * (1.0 - 0.75 * uCloud) + 0.18;
    rock *= 1.0 + relief * 0.24 * (0.45 + light);
    rock += uSunColor * max(relief, 0.0) * 0.12 * light;

    // Snow above the snow line, frayed; everywhere when there is snow cover
    float line = uSnowLine[i] + (n1 - 0.5) * 0.12;
    float white = smoothstep(line - 0.02, line + 0.035, p.y);
    white = max(white, uSnowCover * smoothstep(0.78, 0.6, n1 + f * 0.08));
    vec3 snow = mix(mix(uSnowColor, uMountainFar, 0.62), uSnowColor, clamp(0.52 + relief * 1.25, 0.0, 1.0));
    snow = mix(snow, uMountainFar, (1.0 - f) * 0.22);
    rock = mix(rock, snow, white * 0.92);

    float foot = smoothstep(max(h, 0.05), 0.0, p.y);
    rock = mix(rock, mist, foot * (0.62 - 0.4 * f) + (1.0 - f) * 0.12);
    if (uFog > 0.01 || uRain > 0.01) {
      float drift = vnoise(vec2(p.x * 2.6 - uTime * 0.03 * (1.0 + float(i)), p.y * 9.0 + float(i) * 5.0));
      float bank = (uFog * 1.15 + uRain * 0.32) * smoothstep(0.42, 0.0, p.y - 0.12 * drift) * (0.95 - 0.5 * f);
      rock = mix(rock, mix(uSkyHorizon, uSkyMid, 0.35), clamp(bank, 0.0, 0.96));
    }
    c = mix(c, rock, cover);
  }

  // Boat, far out on the water
  if (uDay > 0.3 && uStorm < 0.2 && uRain < 0.5 && p.y < 0.08) {
    float x = mod(uTime * 0.0045 * (uWind.x < 0.0 ? -1.0 : 1.0) + hash11(uSeed) * 2.0, 2.0) - 1.0;
    vec2 q = p - vec2(x * uHalfW * 0.75, 0.0);
    q.x *= uWind.x < 0.0 ? 1.0 : -1.0;
    float hull = smoothstep(px, -px, max(abs(q.x) - 0.017 - q.y * 0.35, abs(q.y - 0.003) - 0.0032));
    float jib = smoothstep(px, -px, max(max(-q.x - 0.001, q.x - 0.0135 * (1.0 - (q.y - 0.008) / 0.036)), max(0.008 - q.y, q.y - 0.044)));
    float main = smoothstep(px, -px, max(max(q.x + 0.0008, -q.x - 0.0165 * (1.0 - (q.y - 0.008) / 0.05)), max(0.008 - q.y, q.y - 0.058)));
    c = mix(c, uShore * 1.4 + 0.05, hull);
    c = mix(c, mix(uCloudLit, vec3(1.0), 0.5), max(jib * 0.86, main));
  }

  // Shore with forest and cabin
  if (p.y < 0.24) {
    vec2 back = treesAt(p, 0.026, 0.1, 1.0);
    vec3 farWood = mix(uShore, uMountainNear, 0.42);
    farWood = mix(farWood, uSnowColor * 0.9, uSnowCover * smoothstep(0.1, 0.9, back.y) * 0.72);
    c = mix(c, farWood, back.x);

    vec2 hut = (p - vec2(uHalfW * 0.74, shoreHeight(uHalfW * 0.74) - 0.004)) * 0.82;
    float night = 1.0 - smoothstep(0.1, 0.75, uDay * (1.0 - 0.45 * uCloud));
    float body = smoothstep(px, -px, max(abs(hut.x) - 0.03, abs(hut.y - 0.018) - 0.018));
    float roofLine = 0.066 - abs(hut.x) * 0.84;
    float roof = smoothstep(px, -px, max(hut.y - roofLine, 0.03 - hut.y)) * step(abs(hut.x), 0.044);
    float chimney = smoothstep(px, -px, max(abs(hut.x - 0.019) - 0.0045, abs(hut.y - 0.058) - 0.013));
    vec2 smokeP = hut - vec2(0.019, 0.074);
    if (smokeP.y > -0.004 && smokeP.y < 0.2) {
      float rise = max(smokeP.y, 0.0);
      float drift = uWind.x * rise * 1.4 + sin(rise * 42.0 - uTime * 1.3) * 0.006 * smoothstep(0.0, 0.06, rise);
      float plume = exp(-pow((smokeP.x - drift) / (0.004 + rise * 0.13), 2.0));
      plume *= smoothstep(0.35, 0.75, fbm(vec2(smokeP.x * 38.0 - drift * 30.0, rise * 34.0 - uTime * 0.7), 3) + 0.22);
      c = mix(c, mix(uCloudLit, uSkyHorizon, 0.5), plume * smoothstep(0.2, 0.0, rise) * 0.55);
    }
    vec3 wall = mix(uShore * 1.25, vec3(0.32, 0.2, 0.16), 0.45 * uDay + 0.1);
    c = mix(c, wall, body);
    c = mix(c, uShore * 0.75, chimney);
    c = mix(c, mix(uShore * 0.7, uSnowColor, uSnowCover * 0.95), roof);
    vec2 pane = vec2(abs(hut.x) - 0.0125, hut.y - 0.019);
    float window = smoothstep(px, -px, max(abs(pane.x) - 0.0062, abs(pane.y) - 0.0072));
    vec3 lamp = vec3(1.0, 0.76, 0.36);
    float flicker = 0.92 + 0.08 * sin(uTime * 7.0) * sin(uTime * 4.3);
    c = mix(c, mix(uSkyMid * 0.7, lamp * 1.15 * flicker, night), window);
    c += lamp * exp(-length(hut - vec2(0.0, 0.018)) * 24.0) * 0.4 * night * flicker;

    float ground = shoreHeight(p.x);
    float land = smoothstep(-px, px, ground - p.y) * step(0.0, ground);
    vec3 grass = mix(uShore, mix(uSnowColor, uMountainFar, 0.3 * vnoise(p * vec2(14.0, 60.0))), uSnowCover * 0.92);
    c = mix(c, grass, land);
    vec2 front = treesAt(p, 0.047, 0.185, 2.0);
    vec3 wood = mix(uShore, uSnowColor, uSnowCover * smoothstep(0.15, 1.0, front.y) * smoothstep(0.35, 0.65, vnoise(p * 160.0)) * 0.85);
    // The forest stands at the edge, the view stays open in the middle
    c = mix(c, wood, front.x * smoothstep(0.5, 0.72, abs(p.x / uHalfW)));

    if (uWarmNight > 0.01) {
      for (float k = 0.0; k < 14.0; k += 1.0) {
        float r = hash11(k * 7.7 + uSeed);
        float side = k < 9.0 ? -1.0 : 1.0;
        vec2 at = vec2(side * uHalfW * (0.42 + 0.55 * r), 0.035 + 0.075 * hash11(k * 3.3));
        at += vec2(sin(uTime * (0.3 + r * 0.4) + k * 2.0), cos(uTime * (0.4 + r * 0.3) + k)) * vec2(0.022, 0.014);
        float blink = pow(0.5 + 0.5 * sin(uTime * (0.9 + r) + k * 5.0), 3.0);
        float d = length(p - at) / px;
        c += vec3(0.86, 1.0, 0.42) * (exp(-d * d * 0.16) + exp(-d * 0.22) * 0.35) * blink * uWarmNight;
      }
    }
  }

  // Birds on nice days
  if (uDay > 0.4 && uRain < 0.05 && uSnow < 0.05 && uFog < 0.3 && p.y > 0.3) {
    for (float k = 0.0; k < 5.0; k += 1.0) {
      float x = mod(uTime * 0.022 + k * 0.045 + hash11(uSeed + 3.0) * 3.0, 3.4) - 1.7;
      vec2 q = p - vec2(x * uHalfW, 0.66 + 0.02 * sin(uTime * 0.5 + k) - abs(k - 2.0) * 0.02 + k * 0.004);
      if (abs(q.x) > 0.02) continue;
      float flap = 0.35 + 0.55 * sin(uTime * 6.5 + k * 1.9);
      float wing = abs(q.y - abs(q.x) * flap + q.x * q.x * 26.0 * flap);
      c = mix(c, uMountainNear, smoothstep(px * 1.5, 0.0, wing - px * 0.35) * smoothstep(0.0125, 0.009, abs(q.x)) * 0.85);
    }
  }
  return c;
}

vec3 waterAt(vec2 p) {
  float d = -p.y;
  float persp = 1.0 / (d + 0.045);
  float windy = 0.35 + abs(uWind.x) * 0.9 + uStorm * 0.5;
  vec2 q = vec2(p.x * persp * 1.1, persp * 3.2);
  float w1 = vnoise(q * vec2(2.0, 3.0) + vec2(uTime * 0.18, uTime * 0.55)) - 0.5;
  float w2 = vnoise(q * vec2(5.0, 7.0) + vec2(-uTime * 0.3, uTime * 0.9)) - 0.5;
  float ripple = (w1 * 0.7 + w2 * 0.45) * windy;

  float ring = 0.0;
  if (uRain > 0.01) {
    for (float k = 0.0; k < 2.0; k += 1.0) {
      vec2 g = vec2(p.x * persp * 3.4, persp * 5.0) * (1.0 + k * 0.7) + k * 13.0;
      vec2 id = floor(g);
      vec2 r = hash22(id + floor(uTime * 1.1 + hash22(id).x) * 3.7);
      float life = fract(uTime * 1.1 + hash22(id).x);
      vec2 f = fract(g) - 0.5 - (r - 0.5) * 0.4;
      float dist = length(f) - life * 0.42;
      ring += smoothstep(0.05, 0.0, abs(dist)) * (1.0 - life) * step(r.x, uRain * 0.9 + 0.1);
    }
  }

  vec2 mirror = vec2(p.x + ripple * (0.02 + d * 0.16), d * (1.06 + ripple * 0.55) + 0.002);
  vec3 reflection = world(mirror);
  float fresnel = mix(0.86, 0.2, smoothstep(0.0, 0.62, d));
  vec3 body = mix(uWater, uDeep, smoothstep(0.0, 0.5, d));
  body *= 1.0 + ripple * 0.22;
  vec3 c = mix(body, reflection, fresnel);
  c += (uCloudLit * 0.2 + 0.03) * ring;

  // Toward the viewer the water gets dark and calm: the text is there
  c = mix(c, uDeep * 0.62, smoothstep(0.05, 0.34, d) * 0.72);

  // Glitter path under sun and moon
  float glint = smoothstep(0.62, 0.95, vnoise(q * vec2(9.0, 11.0) + vec2(uTime * 0.7, -uTime * 1.2)) + w1 * 0.4);
  float sunPath = exp(-pow((p.x - uSun.x) / (0.05 + d * 0.42), 2.0)) * smoothstep(-0.1, 0.08, uSun.y);
  c += uSunColor * glint * sunPath * 0.75 * (1.0 - 0.85 * uCloud) * smoothstep(0.5, 0.0, d);
  float moonPath = exp(-pow((p.x - uMoon.x) / (0.045 + d * 0.34), 2.0)) * uMoonLight;
  c += vec3(0.75, 0.82, 1.0) * glint * moonPath * 0.55 * smoothstep(0.5, 0.0, d);
  // Light seam where land and water meet
  c = mix(c, mix(uSkyHorizon, uWater, 0.4), smoothstep(0.008, 0.0, d) * 0.4);
  return c;
}

float rainStreaks(vec2 p) {
  float sum = 0.0;
  for (float k = 0.0; k < 3.0; k += 1.0) {
    float scale = 1.0 + k * 0.75;
    vec2 q = p * scale;
    q.x += q.y * uWind.x * 0.42;
    q *= vec2(34.0, 2.3);
    float col = floor(q.x);
    float speed = 3.4 + hash11(col + k * 31.0) * 1.7;
    q.y += uTime * speed + hash11(col * 1.7 + k) * 17.0;
    vec2 cell = vec2(col, floor(q.y));
    vec2 r = hash22(cell + k * 57.0);
    float len = 0.2 + 0.32 * r.y;
    vec2 f = vec2(fract(q.x) - 0.2 - 0.6 * r.x, fract(q.y));
    float streak = smoothstep(0.055, 0.0, abs(f.x)) * smoothstep(0.0, 0.06, f.y) * smoothstep(len, len * 0.35, f.y);
    sum += streak * step(r.x, 0.14 + uRain * 0.62) / scale;
  }
  return sum;
}

float snowFlakes(vec2 p) {
  float sum = 0.0;
  for (float k = 0.0; k < 5.0; k += 1.0) {
    float scale = 5.0 + k * 4.2;
    vec2 q = p * scale;
    float fall = uTime * (0.9 + k * 0.12);
    q.y += fall;
    q.x += -uWind.x * fall * 0.85 + sin(uTime * 0.5 + q.y * 0.55 + k) * 0.3;
    vec2 id = floor(q);
    vec2 r = hash22(id + k * 71.0);
    vec2 f = fract(q) - 0.5 - (r - 0.5) * 0.62;
    float radius = (0.045 + 0.06 * r.y) * (1.0 - k * 0.07);
    float soft = k < 1.0 ? 0.08 : 0.035;
    sum += smoothstep(radius + soft, radius * 0.35, length(f)) * step(r.x, 0.18 + uSnow * 0.66) * (k < 1.0 ? 0.55 : 0.92);
  }
  return min(sum, 1.0);
}

vec3 bolt(vec2 p, vec3 c) {
  if (uFlash < 0.12) return c;
  float seed = uFlashX * 31.0;
  float bend = (fbm(vec2(p.y * 5.0, seed), 4) - 0.5) * 0.34 + (vnoise(vec2(p.y * 46.0, seed)) - 0.5) * 0.022;
  float d = abs(p.x - uFlashX - bend);
  float on = smoothstep(0.02, 0.1, p.y) * smoothstep(0.95, 0.7, p.y);
  c += vec3(0.86, 0.85, 1.0) * on * uFlash * (exp(-d / (px * 1.3)) + exp(-d * 24.0) * 0.32);
  return c;
}

void main() {
  px = 1.0 / uUnitPx;
  vec2 p = vec2((gl_FragCoord.x - 0.5 * uRes.x), gl_FragCoord.y - uHorizonPx) / uUnitPx;

  vec3 c = p.y >= 0.0 ? world(p) : waterAt(p);
  if (p.y >= 0.0) c = bolt(p, c);

  if (uRain > 0.01) c += (uCloudLit * 0.55 + 0.08) * rainStreaks(p) * (0.26 + 0.3 * uRain);
  if (uSnow > 0.01) c = mix(c, mix(uSnowColor, vec3(1.0), 0.35), snowFlakes(p) * 0.9);

  // At the bottom the lake dissolves into haze, the nature show begins behind it
  float rise = gl_FragCoord.y / uSplitPx;
  float alpha = 1.0;
  if (rise < 1.0) {
    vec2 q = gl_FragCoord.xy / uUnitPx;
    float wisps = fbm(vec2(q.x * 3.4 + uTime * 0.035, q.y * 7.0 - uTime * 0.03), 4);
    alpha = smoothstep(0.1, 0.85, rise * 1.25 + (wisps - 0.5) * 0.95 * (1.0 - rise));
    c = mix(mix(uDeep, uSkyMid, 0.35), c, smoothstep(0.1, 0.95, rise));
  }

  // Fine grain against banding in the gradients
  float grain = hash22(gl_FragCoord.xy + fract(uTime) * 61.0).x - 0.5;
  c += grain * 0.014;
  outColor = vec4(clamp(c, 0.0, 1.0) * alpha, alpha);
}
`;
