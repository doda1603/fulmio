/**
 * Sea of blossoms: rows up to the horizon, tulips in spring, lavender in summer. The wind runs
 * through them as a wave, butterflies fly, and scrolling takes you along the rows.
 */
export const FIELDS = `
const float ROW = 0.92;

float mound(vec2 q, out float seed) {
  float id = floor(q.x / ROW + 0.5);
  seed = id;
  float f = abs(q.x / ROW - id) * 2.0;
  float dome = sqrt(max(0.0, 1.0 - pow(f * 1.18, 2.4)));
  float tuft = n2(q * vec2(3.2, 2.6)) * 0.07 + n2(q * vec2(11.0, 10.0)) * 0.1 + n2(q * vec2(29.0, 27.0)) * 0.09;
  return dome * (0.4 + tuft);
}

vec3 petals(float id, float n) {
  if (uSeason < 0.5) {
    float k = mod(id + 40.0, 6.0);
    vec3 c = k < 1.0 ? vec3(0.93, 0.13, 0.17) : k < 2.0 ? vec3(1.0, 0.76, 0.1) : k < 3.0 ? vec3(0.96, 0.4, 0.64)
      : k < 4.0 ? vec3(0.98, 0.95, 0.9) : k < 5.0 ? vec3(0.56, 0.2, 0.72) : vec3(1.0, 0.47, 0.13);
    return c * (0.72 + 0.5 * n);
  }
  return mix(vec3(0.3, 0.17, 0.62), vec3(0.74, 0.5, 0.98), n);
}

float butterfly(vec2 q, float size, float phase, out vec3 col, vec3 tint) {
  float flap = 0.35 + 0.65 * abs(sin(uTime * 8.0 + phase * 9.0));
  vec2 e = vec2(abs(q.x) / flap, q.y) / size;
  float up = length((e - vec2(0.55, 0.32)) * vec2(1.0, 1.15)) - 0.56;
  float dn = length((e - vec2(0.4, -0.42)) * vec2(1.1, 1.0)) - 0.38;
  float d = min(up, dn);
  float a = smoothstep(px / size, -px / size, d);
  col = mix(tint, tint * vec3(0.34, 0.24, 0.24), smoothstep(-0.12, -0.02, d) * 0.85);
  col = mix(col, vec3(1.0), smoothstep(0.1, 0.04, length(e - vec2(0.62, 0.38))) * 0.6);
  float body = smoothstep(px, -px, max(abs(q.x) - size * 0.09, abs(q.y) - size * 0.62));
  col = mix(col, vec3(0.06, 0.04, 0.05), body);
  return max(a, body);
}

vec3 scene(vec2 p) {
  float hz = mix(0.55, 0.62, uScroll);
  float light = max(uDay, uDusk);
  vec2 sun = vec2(0.085, hz + mix(0.04, 0.3, smoothstep(0.05, 0.62, uSunUp)));
  float y = p.y - hz;
  vec3 c = mix(uSkyLow, uSkyMid, smoothstep(0.0, 0.24, y));
  c = mix(c, uSkyTop, smoothstep(0.12, 0.52, y));
  float r = length(p - sun);
  float rays = sunRays(p - sun, uTime);
  c = mix(c, uGlow, clamp(exp(-r * 5.0) * 0.7 + exp(-r * 6.0) * rays * 1.1, 0.0, 1.0));
  // Fair-weather clouds
  float persp = 1.0 / (max(y, 0.0) + 0.2);
  vec2 q = vec2(p.x * persp * 1.15 - uTime * 0.012, persp * 1.5);
  float puff = fbm(q * vec2(1.2, 2.3) + (fbm(q * 2.0, 3) - 0.5) * 0.7, 5);
  float cloud = smoothstep(0.56, 0.72, puff) * smoothstep(0.015, 0.1, y);
  float under = fbm(q * vec2(1.2, 2.3) + vec2(-0.12, 0.2) + (fbm(q * 2.0, 3) - 0.5) * 0.7, 4);
  vec3 fluff = mix(mix(uSkyMid, vec3(0.72, 0.78, 0.9), 0.6), mix(vec3(1.0), uSunColor, 0.25 + 0.45 * uDusk), clamp(0.55 + (puff - under) * 4.0, 0.0, 1.0));
  c = mix(c, fluff, cloud * 0.92);
  c = mix(c, vec3(1.0, 0.99, 0.94), smoothstep(0.034, 0.025, r) * (1.0 - cloud));

  // Ranges of hills in the haze
  for (float k = 0.0; k < 3.0; k += 1.0) {
    float h = (0.062 - 0.018 * k) * fbm(vec2(p.x * (2.2 + k * 1.3) + k * 5.0, 3.0 + k), 4) * 1.75 - 0.012 * k;
    vec3 hill = mix(mix(uSkyLow, uSkyMid, 0.55), mix(vec3(0.2, 0.36, 0.3), vec3(0.34, 0.5, 0.26), k * 0.5), 0.3 + 0.24 * k);
    hill *= 0.92 + 0.14 * n2(vec2(p.x * 60.0, p.y * 90.0));
    c = mix(c, mix(hill, uGlow, 0.24 * exp(-r * 3.0)), smoothstep(px, -px, y - h));
  }
  // Tree and stone house at the end of the rows
  vec2 t = p - vec2(-0.075, hz - 0.004);
  float crown = 0.0;
  for (float k = 0.0; k < 6.0; k += 1.0) {
    vec2 b = t - vec2((hash11(k) - 0.5) * 0.05, 0.046 + 0.026 * hash11(k * 3.0));
    crown = max(crown, smoothstep(0.021 + px, 0.021 - px, length(b) + (n2(p * 190.0) - 0.5) * 0.011));
  }
  float trunk = smoothstep(px, -px, abs(t.x) - 0.0024) * step(0.0, t.y) * step(t.y, 0.04);
  vec3 leaf = mix(vec3(0.06, 0.15, 0.09), vec3(0.32, 0.46, 0.15), smoothstep(-0.03, 0.03, t.x + t.y - 0.05 + (n2(p * 210.0) - 0.5) * 0.045));
  c = mix(c, vec3(0.13, 0.09, 0.07), trunk);
  c = mix(c, leaf * (0.4 + 0.6 * light), crown);
  vec2 hs = p - vec2(-0.022, hz - 0.002);
  float wall = smoothstep(px, -px, max(abs(hs.x) - 0.017, abs(hs.y - 0.009) - 0.009));
  float roof = smoothstep(px, -px, max(hs.y - 0.03 + abs(hs.x) * 0.72, 0.017 - hs.y));
  c = mix(c, vec3(0.86, 0.77, 0.63) * (0.45 + 0.55 * light), wall);
  c = mix(c, vec3(0.7, 0.34, 0.22) * (0.45 + 0.55 * light), roof);
  c = mix(c, mix(vec3(0.2, 0.25, 0.3), vec3(1.0, 0.78, 0.4), uDusk), smoothstep(px, -px, max(abs(abs(hs.x) - 0.008) - 0.0022, abs(hs.y - 0.01) - 0.003)));

  // The field: a height field of rows, the view runs just above it
  vec3 ro = vec3(0.16, 1.22, uTravel * 1.5 + uTime * 0.05 * uCalm);
  vec3 rd = normalize(vec3(p.x * 1.2 + 0.0, y * 1.0, 0.72));
  if (rd.y < -0.0015) {
    float tt = max(0.0, (0.72 - ro.y) / rd.y);
    float step1 = 0.0;
    float seed = 0.0;
    vec3 at = ro;
    bool hit = false;
    for (int i = 0; i < 44; i++) {
      at = ro + rd * tt;
      float h = mound(at.xz, seed);
      if (at.y < h) {
        // Bisect between the last step and this one, otherwise steps remain
        float lo = tt - step1, hi = tt;
        for (int j = 0; j < 5; j++) {
          float mid = 0.5 * (lo + hi);
          vec3 m = ro + rd * mid;
          if (m.y < mound(m.xz, seed)) hi = mid; else lo = mid;
        }
        tt = hi;
        hit = true;
        break;
      }
      step1 = max(0.014, (at.y - h) * 0.5) + tt * 0.004;
      tt += step1;
      if (tt > 70.0 || at.y < 0.0) break;
    }
    at = ro + rd * tt;
    float s1;
    float h = mound(at.xz, s1);
    float e = 0.03 + tt * 0.004;
    float s2;
    vec3 n = normalize(vec3(h - mound(at.xz + vec2(e, 0.0), s2), e * 1.6, h - mound(at.xz + vec2(0.0, e), s2)));
    float speck = n2(at.xz * vec2(29.0, 27.0)) * 0.5 + n2(at.xz * vec2(61.0, 57.0)) * 0.5;
    speck = mix(speck, 0.5, smoothstep(6.0, 26.0, tt));
    float gust = n2(at.xz * vec2(0.24, 0.32) + vec2(-uTime * 0.55 * (0.4 + abs(uWind)), uTime * 0.25));
    vec3 bloom = petals(s1, clamp(speck * 1.25 - 0.1 + (gust - 0.5) * 0.7, 0.0, 1.0));
    vec3 green = mix(vec3(0.05, 0.13, 0.05), vec3(0.3, 0.46, 0.17), speck);
    float topness = smoothstep(uSeason < 0.5 ? 0.3 : 0.12, uSeason < 0.5 ? 0.42 : 0.34, h + (speck - 0.5) * 0.14);
    vec3 soil = mix(vec3(0.24, 0.16, 0.11), vec3(0.46, 0.34, 0.24), speck);
    vec3 field = mix(soil, mix(green, bloom, topness), smoothstep(0.02, 0.1, h));
    vec3 sd = normalize(vec3((sun.x - 0.0) * 1.6, 0.34 + (sun.y - hz), 0.6));
    float dif = clamp(dot(n, sd) * 0.75 + 0.32, 0.0, 1.0);
    field *= mix(0.32, 1.22, dif) * (0.42 + 0.62 * light);
    field = mix(field, field * uSunColor * 1.35, 0.35 + 0.35 * uDusk);
    field += bloom * uGlow * pow(clamp(dot(rd, sd), 0.0, 1.0), 5.0) * 0.4 * topness;
    float haze = 1.0 - exp(-tt * tt * 0.0011);
    field = mix(field, mix(mix(uSkyLow, uSkyMid, 0.3), petals(s1, 0.75), 0.42), haze);
    c = mix(c, field, smoothstep(0.0, 0.003, -y));
  }

  // Pollen against the light
  for (float k = 0.0; k < 3.0; k += 1.0) {
    float scale = 7.0 + k * 6.0;
    vec2 g = p * scale + vec2(uTime * (0.1 + 0.05 * k) * (0.5 + uWind), sin(uTime * 0.3 + k) * 0.2 + uTravel * 0.7);
    vec2 h = hash22(floor(g) + k * 17.0);
    float d = length(fract(g) - 0.5 - (h - 0.5) * 0.7) / scale / px;
    c += uSunColor * (exp(-d * d * 0.09) * 0.5) * step(0.8, h.x) * (0.5 + 0.5 * sin(uTime + h.y * 30.0)) * light;
  }
  // Butterflies
  for (float k = 0.0; k < 5.0; k += 1.0) {
    float s = hash11(k * 3.7);
    vec2 at = vec2(sin(uTime * (0.17 + 0.08 * s) + k * 2.1) * halfW * 0.82, hz - 0.2 + 0.17 * s + 0.045 * sin(uTime * 0.7 + k * 1.7) + 0.03 * cos(uTime * 1.3 + k));
    float size = 0.0085 + 0.011 * hash11(k * 7.9);
    vec2 b = p - at;
    if (length(b) > size * 2.0) continue;
    float tilt = 0.5 * sin(uTime * 0.9 + k);
    b = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * b;
    vec3 col;
    vec3 tint = k < 1.0 ? vec3(1.0, 0.55, 0.12) : k < 2.0 ? vec3(0.4, 0.68, 1.0) : k < 3.0 ? vec3(1.0, 0.9, 0.38) : vec3(1.0, 0.98, 0.92);
    float a = butterfly(b, size, k, col, tint);
    c = mix(c, col * (0.5 + 0.5 * light), a);
  }

  // Blossoms close to the lens, out of focus
  for (float k = 0.0; k < 14.0; k += 1.0) {
    float s = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
    float rr = hash11(k * 2.9 + 4.0);
    float x = s * mix(halfW * 0.45, halfW * 1.02, rr);
    float top = 0.03 + 0.15 * hash11(k * 6.1) * (0.4 + 0.6 * abs(x) / halfW);
    float sway = 0.014 * sin(uTime * (0.9 + 0.4 * rr) + k) * (0.6 + abs(uWind));
    vec2 b = p - vec2(x + sway * smoothstep(0.0, 0.2, p.y), top);
    float blur = 0.0035 + 0.002 * hash11(k);
    float stem = smoothstep(0.0022 + blur, 0.0, abs(p.x - x - sway * smoothstep(0.0, 0.2, p.y))) * step(p.y, top);
    c = mix(c, vec3(0.13, 0.26, 0.1) * (0.4 + 0.6 * light), stem * 0.85);
    float flower;
    if (uSeason < 0.5) {
      vec2 e = b / vec2(0.017, 0.024);
      flower = smoothstep(1.0 + blur / 0.017, 1.0 - blur / 0.017, length(e) + 0.2 * max(0.0, e.y) * abs(sin(e.x * 4.5)));
    } else {
      float len = 0.055;
      float w = 0.0085 * (0.75 + 0.35 * sin(b.y * 420.0)) * smoothstep(0.03, 0.0, b.y) * smoothstep(-len, -len * 0.7, b.y);
      flower = smoothstep(w + blur, w - blur, abs(b.x)) * step(-len, b.y) * step(b.y, 0.03);
    }
    vec3 tint = petals(floor(rr * 6.0), 0.5 + 0.5 * smoothstep(-0.01, 0.01, b.x));
    c = mix(c, tint * (0.42 + 0.65 * light), flower * 0.94);
  }
  return c;
}
`;
