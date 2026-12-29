/** Diamond dust: clear cold, ice crystals in the air paint rings and sun dogs around the sun. */
export const HALO = `
vec3 spectrum(float t) {
  // Red inside, blue outside, as in the real 22-degree halo
  return clamp(vec3(1.35 - abs(t - 0.16) * 3.2, 1.3 - abs(t - 0.42) * 3.0, 1.35 - abs(t - 0.76) * 2.5), 0.0, 1.0);
}

vec3 arc(float r, float at, float width) {
  float t = (r - at) / width;
  return spectrum(t) * smoothstep(-0.15, 0.1, t) * smoothstep(1.9, 0.35, t);
}

float frosted(vec2 q, float h, float seed, out vec3 shade) {
  // Spruces that turn into round figures under their load of snow
  float t = q.y / h;
  shade = vec3(0.0);
  if (t < -0.02 || t > 1.04) return 0.0;
  float w = h * 0.19 * pow(max(0.0, 1.0 - t), 0.55) * (1.0 + 0.1 * sin(t * 21.0 + seed * 9.0)) + h * 0.012;
  float x = q.x - 0.05 * h * (seed - 0.5) * t * t * 3.0;
  float lump = (n2(vec2(q.x, q.y) / h * 13.0 + seed * 31.0) - 0.5) * h * 0.075;
  float a = smoothstep(px, -px, abs(x) + lump - w);
  float side = clamp(x / max(w, 0.0001), -1.0, 1.0);
  float bump = n2(q / h * 19.0 + seed * 17.0);
  float dark = smoothstep(0.6, 0.7, fbm(q / h * vec2(21.0, 34.0) + seed * 5.0, 3)) * smoothstep(0.8, 0.1, t);
  shade = vec3(side, bump, dark);
  return a;
}

vec3 scene(vec2 p) {
  float hz = 0.32 + lift(0.03);
  float low = uDusk;
  vec2 sun = vec2(0.0, hz + mix(0.24, 0.36, smoothstep(0.05, 0.5, uSunUp)) + 0.03 * uScroll);
  float y = p.y - hz;
  vec3 c = mix(uSkyLow, uSkyMid, smoothstep(0.0, 0.32, y));
  c = mix(c, uSkyTop, smoothstep(0.18, 0.72, y));
  c = mix(c, vec3(0.95, 0.86, 0.86), 0.22 * exp(-abs(y - 0.04) * 13.0));

  // Veil of crystals, with the sun and its pillar in it
  vec2 d = p - sun;
  float r = length(d);
  float veil = 0.74 + 0.4 * fbm(p * vec2(3.0, 9.0) + vec2(uTime * 0.012, 0.0), 4);
  vec3 warm = mix(vec3(1.0, 0.97, 0.88), uGlow, 0.35 + 0.4 * low);
  c = mix(c, warm, clamp(exp(-r * 9.0) * 0.9 + exp(-r * 3.4) * 0.3, 0.0, 1.0));
  c += warm * exp(-abs(d.x) * 95.0) * exp(-abs(d.y) * 5.2) * 0.42 * veil;
  c = mix(c, vec3(1.0), smoothstep(0.034, 0.022, r));

  float ring = min(0.178, halfW * 0.79);
  // Inside the ring the sky is darker, that makes it visible
  c *= 1.0 - 0.13 * smoothstep(ring, ring * 0.86, r) * smoothstep(0.05, 0.11, r);
  float shimmer = 0.85 + 0.15 * sin(uTime * 0.7);
  c += arc(r, ring, 0.026) * 0.5 * veil * shimmer * (0.55 + 0.6 * smoothstep(-0.4, 1.0, d.y / max(r, 0.01)));
  c += arc(r, ring * 2.05, 0.05) * 0.2 * veil * smoothstep(-0.05, 0.12, d.y);
  // Upper tangent arc
  float tang = d.y - ring - abs(d.x) * abs(d.x) * (2.6 / ring) * 0.42;
  c += spectrum(tang / 0.022) * smoothstep(-0.003, 0.002, tang) * smoothstep(0.036, 0.008, tang) * exp(-abs(d.x) * 17.0) * 0.95 * veil;
  // Circumzenithal arc: the smiling rainbow at the very top
  vec2 z = p - vec2(sun.x, sun.y + ring * 2.05 + 0.2);
  float zr = (0.2 - length(z * vec2(0.82, 1.0))) / 0.026;
  c += clamp(vec3(1.4 - abs(zr - 0.05) * 3.0, 1.35 - abs(zr - 0.5) * 3.0, 1.35 - abs(zr - 0.95) * 3.0), 0.0, 1.0)
    * smoothstep(-0.4, 0.1, zr) * smoothstep(1.5, 0.9, zr) * smoothstep(0.02, -0.09, z.y) * 0.72 * veil;
  // Sun dogs with tails on the parhelic circle
  c += vec3(0.95, 0.97, 1.0) * exp(-abs(d.y) * 260.0) * smoothstep(0.05, ring, abs(d.x)) * smoothstep(0.75, 0.2, abs(d.x)) * 0.17 * veil;
  for (float k = -1.0; k < 2.0; k += 2.0) {
    vec2 m = d - vec2(k * (ring + 0.012), 0.0);
    float out1 = m.x * k;
    float core = exp(-dot(m * vec2(1.0, 0.85), m * vec2(1.0, 0.85)) * 3400.0);
    float tail = exp(-max(out1, 0.0) * 21.0) * smoothstep(-0.014, 0.004, out1) * exp(-abs(m.y) * 95.0);
    c += (mix(vec3(1.0, 0.5, 0.24), vec3(0.94, 0.98, 1.0), smoothstep(-0.012, 0.008, out1)) * core * 1.25 + vec3(0.9, 0.95, 1.0) * tail * 0.42) * shimmer;
  }

  // Distant mountains in pastel
  for (float k = 0.0; k < 3.0; k += 1.0) {
    float h = (0.085 - 0.02 * k) * fbm(vec2(p.x * (3.0 + k * 2.0) + k * 9.0 + uTravel * 0.01 * k, 2.0 + k), 5) * 1.6 - 0.018 * k;
    float below = h - y;
    if (below < -px) continue;
    float relief = clamp(0.5 + dot(rockSlope(vec2(p.x * 46.0, below * 40.0) + k * 7.0), vec2(-sign(p.x), -0.6)), 0.0, 1.0);
    vec3 snow = mix(mix(uSkyMid, vec3(0.36, 0.45, 0.72), 0.5), mix(vec3(1.0, 0.95, 0.95), uSunColor, 0.35 * low), relief);
    c = mix(c, mix(snow, uSkyLow, 0.55 - 0.2 * k), smoothstep(-px, px, below));
  }

  // Snowfield: waves, blue shadows, the sun's path of light and a thousand sparkles
  vec3 bright = mix(vec3(0.98, 0.985, 1.0), mix(uSunColor, vec3(1.0, 0.8, 0.72), 0.5), low * 0.7);
  vec3 blue = mix(vec3(0.42, 0.57, 0.86), vec3(0.42, 0.36, 0.68), low * 0.75);
  float edge = hz - 0.006 + 0.018 * (fbm(vec2(p.x * 3.4 + 2.0, 1.0), 3) - 0.5);
  if (p.y < edge) {
    float dz = edge - p.y;
    float zz = 0.06 / (dz + 0.008);
    vec2 g = vec2(p.x * zz * 5.0, zz * 2.4 + uTravel * 0.7);
    float dune = fbm(g * vec2(0.75, 1.25) + 3.0, 4);
    float duneUp = fbm(g * vec2(0.75, 1.25) + 3.0 + vec2(0.0, 0.14), 4);
    float slope = clamp(0.56 + (duneUp - dune) * 5.2, 0.0, 1.0);
    vec3 snow = mix(blue, bright, slope);
    snow = mix(snow, warm, exp(-pow(p.x / (0.035 + dz * 0.4), 2.0)) * 0.4 * slope);
    float ripple = n2(vec2(g.x * 2.0, g.y * 15.0)) * smoothstep(0.03, 0.2, dz);
    snow *= 0.94 + 0.09 * ripple;
    for (float k = 0.0; k < 2.0; k += 1.0) {
      vec2 s = p * (95.0 + 70.0 * k) + vec2(0.0, uTravel * 45.0);
      vec2 h = hash22(floor(s) + k * 9.0);
      float blink = pow(0.5 + 0.5 * sin(uTime * (1.0 + 3.0 * h.y) + h.x * 60.0 + p.x * 30.0), 22.0);
      float s1 = exp(-pow(length(fract(s) - 0.5 - (h - 0.5) * 0.5) / (95.0 + 70.0 * k) / px, 2.0) * 0.35);
      snow += mix(vec3(1.0), spectrum(h.y), 0.55) * s1 * blink * step(0.42, h.x) * 1.15;
    }
    c = mix(c, snow, smoothstep(0.0, 0.002, dz));
  }

  // Snow figures left and right, the big ones in front
  for (float k = 0.0; k < 16.0; k += 1.0) {
    float s = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
    float near = floor(k / 2.0) / 7.0;
    float rnd = hash11(k * 4.3 + 1.0);
    float x = s * (halfW * mix(0.34, 1.0, rnd) + 0.05 * near);
    float h = mix(0.055, 0.34, near * near) * (0.75 + 0.5 * rnd);
    float foot = hz - mix(0.004, 0.23, near * near) - 0.02 * rnd;
    if (abs(x) < h * 0.2 + 0.035) continue;
    vec3 sh;
    float a = frosted(p - vec2(x, foot), h, rnd, sh);
    if (a < 0.002) continue;
    float lit = clamp(0.5 - sh.x * s * 0.62 + (sh.y - 0.5) * 0.75, 0.0, 1.0);
    vec3 col = mix(blue * 0.86, bright, lit);
    col = mix(col, vec3(0.1, 0.19, 0.26), sh.z * 0.6);
    col = mix(col, uSkyLow, 0.35 * (1.0 - near));
    // The foot sinks into the drift, its shadow lies behind it
    float drift = (p.y - foot) / h + (n2(vec2(p.x * 40.0, k)) - 0.5) * 0.07;
    c = mix(c, col, a * smoothstep(0.0, 0.1, drift));
  }

  // Diamond dust floats and flashes in all colors
  for (float k = 0.0; k < 3.0; k += 1.0) {
    float scale = 9.0 + k * 9.0;
    vec2 q = p * scale + vec2(uTime * 0.05 * (1.0 + k * 0.4) + uWind * uTime * 0.05, uTime * 0.11 * (1.0 + 0.3 * k) + uTravel * (0.6 + k * 0.4));
    vec2 id = floor(q);
    vec2 h = hash22(id + k * 31.0);
    vec2 f = (fract(q) - 0.5 - (h - 0.5) * 0.7) / scale / px;
    float blink = pow(0.5 + 0.5 * sin(uTime * (1.4 + 2.6 * h.x) + h.y * 50.0), 9.0);
    float star = exp(-dot(f, f) * 0.22) + exp(-abs(f.x) * 1.3 - abs(f.y) * 0.16) * 0.55 + exp(-abs(f.y) * 1.3 - abs(f.x) * 0.16) * 0.55;
    c += mix(vec3(1.0), spectrum(fract(h.x * 7.0)), 0.5) * star * blink * step(0.55, h.y) * (0.5 + 0.6 * exp(-r * 2.4));
  }
  return c;
}
`;
