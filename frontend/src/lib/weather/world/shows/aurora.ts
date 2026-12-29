/** Northern lights: curtains of light over a frozen lake in which they are reflected. */
export const AURORA = `
/** One curtain: curved lower edge, above it rays that fray out upward */
vec3 curtain(vec2 p, float hz, float k) {
  float t = uTime * 0.045 * uCalm + k * 13.0;
  float x = p.x * (1.0 + 0.25 * k) + uTravel * 0.012 * (k + 1.0);
  // Folds: the edge swings in arcs, tighter where it bunches up
  float bend = (n2(vec2(x * 2.1 + t * 0.8, k * 7.0 + t * 0.35)) - 0.5) * 0.44
    + (n2(vec2(x * 5.3 - t * 1.1, k * 3.0 + 9.0 + t * 0.5)) - 0.5) * 0.17
    + (n2(vec2(x * 13.0 + t * 1.9, k + 4.0)) - 0.5) * 0.045;
  float slope = 0.42 * (k - 1.0) * x;
  float base = hz + 0.17 + 0.075 * k + bend + slope;
  float up = p.y - base;
  if (up < -0.05) return vec3(0.0);
  float shear = x + up * (0.12 - 0.09 * k) + bend * 0.25;
  float ray = n2(vec2(shear * 38.0 + t * 2.0, t * 0.9)) * 0.55 + n2(vec2(shear * 95.0 - t * 3.0, 3.0 + t)) * 0.45;
  float tall = (0.2 + 0.24 * n2(vec2(shear * 6.0 + t, k * 5.0 + t * 0.6))) * (0.7 + 0.6 * ray);
  float body = smoothstep(-0.018, 0.016, up) * exp(-max(up, 0.0) / tall * 1.7);
  float rim = exp(-abs(up - 0.008) * 60.0) * 0.75;
  float light = (body * (0.34 + 0.95 * ray * ray) + rim * (0.4 + 0.6 * ray));
  light *= 0.35 + 0.85 * smoothstep(0.22, 0.62, n2(vec2(x * 2.7 - t * 0.7, k * 9.0 + t * 0.4)));
  float h = clamp(up / 0.42, 0.0, 1.0);
  vec3 col = mix(vec3(0.16, 1.0, 0.5), vec3(0.1, 0.82, 0.78), smoothstep(0.08, 0.3, h));
  col = mix(col, vec3(0.42, 0.36, 1.0), smoothstep(0.24, 0.58, h));
  col = mix(col, vec3(0.92, 0.26, 0.72), smoothstep(0.5, 0.95, h));
  col = mix(col, vec3(0.86, 0.36, 0.66), rim * 0.35);
  return col * light;
}

vec3 curtains(vec2 p, float hz) {
  vec3 sum = curtain(p, hz, 0.0) * 0.62 + curtain(p, hz, 1.0) * 1.0 + curtain(p, hz, 2.0) * 0.7;
  float veil = fbm(p * vec2(2.2, 1.4) + vec2(uTime * 0.015, 0.0), 4);
  sum += vec3(0.06, 0.42, 0.3) * veil * veil * smoothstep(0.0, 0.4, p.y - hz) * 0.55;
  return sum;
}

float ridgeLine(float x, float s, float f) {
  float h = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    h += a * (1.0 - abs(n2(vec2(x * f + s, s)) * 2.0 - 1.0));
    a *= 0.5;
    f *= 2.1;
  }
  return h;
}

vec3 polar(vec2 p, float hz) {
  float y = p.y - hz;
  vec3 c = mix(vec3(0.035, 0.12, 0.2), vec3(0.012, 0.03, 0.1), smoothstep(0.0, 0.5, y));
  c = mix(c, uSkyTop * 0.6, 0.35);
  c += vec3(0.85, 0.92, 1.0) * (stars(p, 26.0, uTime) + stars(p + 3.7, 48.0, uTime * 1.3) * 0.5) * smoothstep(0.02, 0.2, y);
  vec3 glow = curtains(p, hz);
  c = c * (1.0 - 0.5 * clamp(max(glow.g, glow.b), 0.0, 1.0)) + glow;
  vec2 at = vec2(-0.11, hz + 0.32);
  c += vec3(0.45, 0.6, 0.95) * exp(-length(p - at) * 11.0) * 0.16;
  vec4 m = moonDisc(p, at, 0.022);
  c = mix(c, m.rgb, m.a * 0.95);
  // Snow-covered mountains in the green glow
  for (float k = 0.0; k < 2.0; k += 1.0) {
    float h = (k < 1.0 ? 0.135 : 0.075) * ridgeLine(p.x + k * 3.0 + uTravel * 0.004 * (1.0 + k), 5.0 + k * 9.0, k < 1.0 ? 3.1 : 5.2) + (k < 1.0 ? 0.0 : -0.012);
    float below = h - y;
    if (below < -px) continue;
    float relief = clamp(dot(rockSlope(vec2(p.x * 38.0, below * 27.0) + k * 11.0), vec2(-0.75, -0.8)), -0.6, 1.0);
    vec3 snow = mix(vec3(0.02, 0.065, 0.13), vec3(0.24, 0.62, 0.6), clamp(0.36 + relief * 0.9, 0.0, 1.0));
    snow = mix(snow, vec3(0.05, 0.16, 0.22), k < 1.0 ? 0.35 : 0.0);
    c = mix(c, snow, smoothstep(-px, px, below));
  }
  return c;
}

vec3 scene(vec2 p) {
  float hz = mix(0.31, 0.38, uScroll);
  vec3 c;
  if (p.y > hz) {
    c = polar(p, hz);
  } else {
    // Bare ice: mirror image, broken by cracks and streaks of snow
    float d = hz - p.y;
    float z = 0.09 / (d + 0.012);
    vec2 g = vec2(p.x * z * 5.0, z * 2.0 + uTravel * 0.25);
    float ripple = (n2(g * 2.0) - 0.5) * 0.02 * (1.0 + d * 3.0);
    c = polar(vec2(p.x + ripple, hz + d * 1.12 + ripple * 0.6), hz) * mix(0.82, 0.5, smoothstep(0.0, 0.4, d));
    c = mix(c, vec3(0.012, 0.06, 0.1), 0.16 + 0.3 * smoothstep(0.0, 0.45, d));
    float crack = 0.0;
    for (float k = 0.0; k < 3.0; k += 1.0) {
      vec2 w = g * (0.55 + k * 0.5) + k * 7.0;
      w += (vec2(n2(w * 1.4), n2(w * 1.4 + 5.0)) - 0.5) * 0.9;
      crack += smoothstep(0.035 + 0.02 * k, 0.0, abs(n2(w) - 0.5)) * (0.65 - 0.17 * k);
    }
    c += vec3(0.3, 0.75, 0.78) * crack * 0.24 * smoothstep(0.0, 0.09, d);
    float drift = smoothstep(0.56, 0.78, fbm(vec2(g.x * 0.9 + uTime * 0.02, g.y * 2.6), 4));
    c = mix(c, vec3(0.16, 0.4, 0.44), drift * 0.6);
    c = mix(c, vec3(0.2, 0.5, 0.5), smoothstep(0.012, 0.0, d) * 0.5);
  }

  // Firs on the shore frame the picture; between them stands a tent with a light
  for (float k = 0.0; k < 18.0; k += 1.0) {
    float s = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
    float r = hash11(k * 3.3 + 2.0);
    float x = s * (halfW * (0.5 + 0.55 * r) + 0.02);
    float h = (0.09 + 0.22 * hash11(k * 5.9)) * (0.55 + 0.6 * r);
    float foot = hz - 0.045 - 0.05 * r;
    float a = conifer(p - vec2(x, foot), h, h * 0.2, r);
    vec3 wood = mix(vec3(0.004, 0.018, 0.035), vec3(0.09, 0.26, 0.28), smoothstep(0.35, 0.8, n2(p * 150.0)) * smoothstep(0.0, 1.0, (p.y - foot) / h) * 0.7);
    c = mix(c, wood, a);
  }
  float bank = hz - 0.04 + 0.045 * smoothstep(halfW * 0.3, halfW, abs(p.x)) - 0.075 * smoothstep(halfW * 0.62, 0.0, abs(p.x)) - 0.006 * n2(vec2(p.x * 40.0, 1.0));
  float edge = smoothstep(px, -px, p.y - bank) * smoothstep(halfW * 0.2, halfW * 0.5, abs(p.x));
  // Snowy shore: drifts in the green glow, blades of grass and grain
  vec2 wq = vec2(p.x * 7.0, (bank - p.y) * 26.0);
  float heap = fbm(wq, 5);
  float heapUp = fbm(wq + vec2(0.12, 0.3), 5);
  float shine = clamp(0.4 + (heap - heapUp) * 3.4, 0.0, 1.0) * mix(1.0, 0.45, smoothstep(0.0, 0.3, bank - p.y));
  c = mix(c, mix(vec3(0.015, 0.075, 0.12), vec3(0.14, 0.42, 0.42), shine) * (0.93 + 0.14 * n2(p * 420.0)), edge * 0.96);
  vec2 tent = p - vec2(-halfW * 0.44, hz - 0.052);
  float cloth = smoothstep(px, -px, max(abs(tent.x) - 0.022 * (1.0 - tent.y / 0.03), -tent.y)) * step(tent.y, 0.03);
  float flicker = 0.93 + 0.07 * sin(uTime * 5.0) * sin(uTime * 3.1);
  c += vec3(1.0, 0.5, 0.14) * exp(-length(tent - vec2(0.0, 0.01)) * 20.0) * 0.4 * flicker;
  c = mix(c, mix(vec3(0.95, 0.42, 0.1), vec3(1.0, 0.85, 0.45), exp(-length(tent - vec2(0.0, 0.007)) * 75.0)) * flicker, cloth);
  c = mix(c, vec3(0.3, 0.1, 0.03), cloth * smoothstep(px, 0.0, abs(tent.x) - 0.0006));
  return c;
}
`;
