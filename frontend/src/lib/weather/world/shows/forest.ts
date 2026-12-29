/**
 * Sunlit forest: scrolling takes you walking between the trunks. In sunshine golden rays and
 * leaves fall, in fog the forest vanishes into gray, and a stag stands in it.
 */
export const FOREST = `
/** Stag in profile, looking left; height up to the shoulder about 0.75 */
float stag(vec2 q, float s) {
  q /= s;
  float d = length((q - vec2(0.02, 0.62)) * vec2(0.45, 1.0)) - 0.145;
  d = min(d, length((q - vec2(-0.2, 0.64)) * vec2(0.9, 0.95)) - 0.165);
  d = min(d, length((q - vec2(0.24, 0.63)) * vec2(0.95, 1.0)) - 0.15);
  d = min(d, seg(q, vec2(-0.25, 0.7), vec2(-0.44, 1.0), 0.12, 0.058));
  d = min(d, seg(q, vec2(-0.45, 1.02), vec2(-0.63, 0.94), 0.056, 0.03));
  d = min(d, seg(q, vec2(-0.41, 1.05), vec2(-0.33, 1.11), 0.024, 0.008));
  d = min(d, seg(q, vec2(0.37, 0.68), vec2(0.42, 0.58), 0.03, 0.012));
  // Legs with joints
  d = min(d, min(seg(q, vec2(-0.26, 0.56), vec2(-0.27, 0.29), 0.052, 0.024), seg(q, vec2(-0.27, 0.29), vec2(-0.26, 0.0), 0.024, 0.018)));
  d = min(d, min(seg(q, vec2(-0.15, 0.56), vec2(-0.13, 0.29), 0.052, 0.024), seg(q, vec2(-0.13, 0.29), vec2(-0.14, 0.0), 0.024, 0.018)));
  d = min(d, min(seg(q, vec2(0.2, 0.58), vec2(0.27, 0.32), 0.075, 0.027), seg(q, vec2(0.27, 0.32), vec2(0.23, 0.0), 0.026, 0.018)));
  d = min(d, min(seg(q, vec2(0.3, 0.6), vec2(0.38, 0.33), 0.07, 0.027), seg(q, vec2(0.38, 0.33), vec2(0.34, 0.0), 0.026, 0.018)));
  // Antlers
  d = min(d, min(seg(q, vec2(-0.44, 1.06), vec2(-0.32, 1.22), 0.017, 0.015), seg(q, vec2(-0.32, 1.22), vec2(-0.31, 1.42), 0.015, 0.012)));
  d = min(d, min(seg(q, vec2(-0.31, 1.42), vec2(-0.39, 1.56), 0.012, 0.005), seg(q, vec2(-0.31, 1.42), vec2(-0.22, 1.54), 0.012, 0.005)));
  d = min(d, min(seg(q, vec2(-0.37, 1.15), vec2(-0.5, 1.25), 0.012, 0.005), seg(q, vec2(-0.32, 1.3), vec2(-0.45, 1.41), 0.012, 0.005)));
  d = min(d, min(seg(q, vec2(-0.49, 1.06), vec2(-0.6, 1.2), 0.015, 0.013), seg(q, vec2(-0.6, 1.2), vec2(-0.62, 1.38), 0.013, 0.01)));
  d = min(d, min(seg(q, vec2(-0.62, 1.38), vec2(-0.55, 1.51), 0.01, 0.005), seg(q, vec2(-0.62, 1.38), vec2(-0.71, 1.49), 0.01, 0.005)));
  d = min(d, min(seg(q, vec2(-0.55, 1.13), vec2(-0.7, 1.19), 0.011, 0.005), seg(q, vec2(-0.61, 1.28), vec2(-0.75, 1.34), 0.011, 0.005)));
  return d * s;
}

vec3 scene(vec2 p) {
  p.y -= lift(0.1);
  float light = 0.22 + 0.78 * max(uDay, uDusk * 0.85);
  float gold = uGold;
  vec2 sun = vec2(0.055, 0.73);
  vec3 haze = mix(mix(vec3(0.6, 0.68, 0.69), uSkyLow, 0.35), mix(vec3(1.0, 0.86, 0.5), uSunColor, 0.35), gold) * light;
  vec3 deep = mix(vec3(0.085, 0.125, 0.135), vec3(0.15, 0.115, 0.04), gold) * light;
  float r = length(p - sun);
  vec3 c = mix(haze * 0.74, haze, smoothstep(0.0, 0.75, p.y));
  c = mix(c, mix(haze, vec3(1.0, 0.97, 0.85), 0.75), exp(-r * (gold > 0.5 ? 4.6 : 3.4)) * (0.45 + 0.5 * gold) * light);
  c = mix(c, vec3(1.0, 0.985, 0.9), smoothstep(0.075, 0.0, r) * (0.25 + 0.55 * gold) * light);

  float walk = uTravel * 0.38 + uTime * 0.006 * uCalm;
  float first = floor(walk * 8.0);
  // From back to front: trunks, foliage and ground for each depth
  for (float i = 13.0; i >= 0.0; i -= 1.0) {
    float id = first + i + 1.0;
    float z = (id / 8.0 - walk);
    if (z < 0.035) continue;
    float near = 1.0 / (0.22 + z * 1.9);
    float fog = exp(-z * mix(1.6, 1.15, gold));
    vec2 q = vec2(p.x, p.y - 0.5) / near;
    vec3 wood = mix(haze * 0.94, deep, fog);

    // Canopy above and ferns below, each layer with its own edge
    float s = hash11(id * 3.3) * 40.0;
    float roof = 0.43 + 0.17 * fbm(vec2(q.x * 2.6 + s, 1.0), 4) + 0.07 * n2(vec2(q.x * 17.0 + s, 3.0)) - 0.1 * smoothstep(0.0, 0.5, abs(q.x));
    float leaf = smoothstep(0.3, 0.7, n2(ROT * q * 52.0 + s) * 0.55 + n2(ROT * ROT * q * 117.0 + s) * 0.45);
    float canopy = smoothstep(0.0, 0.03, q.y - roof + (leaf - 0.5) * 0.13);
    vec3 crown = mix(wood, mix(vec3(0.36, 0.48, 0.4), mix(vec3(0.98, 0.62, 0.12), vec3(0.93, 0.36, 0.1), hash11(id)), gold) * light, (0.25 + 0.5 * leaf) * fog);
    crown += uSunColor * gold * leaf * exp(-r * 3.2) * 0.42 * light;
    c = mix(c, mix(haze, crown, 0.3 + 0.7 * fog), canopy * (0.55 + 0.4 * fog));

    // Trunks: the middle stays clear, so that the path is open
    float cell = 0.21;
    float base = floor(q.x / cell);
    for (float k = -1.0; k <= 1.0; k += 1.0) {
      float t = base + k;
      float h = hash11(t * 1.7 + id * 7.1);
      float x = (t + 0.5 + (h - 0.5) * 0.7) * cell;
      if (abs(x) < 0.12 || h < 0.22) continue;
      float w = 0.011 + 0.021 * hash11(t * 4.1 + id);
      float lean = (h - 0.5) * 0.09 * q.y + 0.007 * sin(q.y * 7.0 + h * 20.0);
      float dx = q.x - x - lean;
      float flare = 0.03 * exp(-(q.y + 0.4) * 11.0);
      float a = smoothstep(px / near, -px / near, abs(dx) - w - flare);
      if (a < 0.002) continue;
      float e = dx / w;
      float bark = n2(vec2(e * 3.0 + t * 9.0, q.y * 24.0)) * 0.55 + n2(vec2(e * 9.0, q.y * 62.0)) * 0.45;
      vec3 col = wood * (0.72 + 0.5 * bark);
      // Rim light on the side toward the sun
      float rim = smoothstep(0.35, 1.0, e * sign(sun.x - p.x + 0.0001));
      col = mix(col, mix(vec3(0.85, 0.92, 0.92), vec3(1.0, 0.8, 0.4), gold) * light, rim * (0.3 + 0.42 * gold) * exp(-r * 1.5) * (0.35 + 0.65 * fog));
      float moss = smoothstep(0.52, 0.76, bark + 0.24 * smoothstep(0.1, -0.35, q.y)) * smoothstep(0.3, -0.35, q.y);
      col = mix(col, vec3(0.32, 0.46, 0.14) * light, moss * 0.5 * fog);
      c = mix(c, col, a * (0.35 + 0.65 * fog));
    }

    // Forest floor
    float floor1 = -0.395 + 0.045 * fbm(vec2(q.x * 3.0 + s, 5.0), 3) + 0.05 * smoothstep(0.09, 0.32, abs(q.x));
    float tuft = 0.02 * n2(vec2(q.x * 62.0 + s, 7.0)) * smoothstep(0.06, 0.16, abs(q.x));
    float ground = smoothstep(px / near, -px / near, q.y - floor1 - tuft);
    vec2 lq = ROT * vec2(q.x * 74.0 + s, (q.y - floor1) * 150.0);
    float litter = n2(lq) * 0.55 + n2(ROT * lq * 2.3) * 0.45;
    vec3 earth = mix(mix(vec3(0.16, 0.2, 0.13), vec3(0.42, 0.24, 0.07), gold), mix(vec3(0.34, 0.42, 0.24), vec3(0.95, 0.58, 0.14), gold), litter * 0.75) * light;
    earth = mix(earth, uSunColor * light, gold * smoothstep(0.62, 0.8, n2(vec2(q.x * 7.0 + s, q.y * 13.0))) * 0.42);
    c = mix(c, mix(haze * 0.9, earth, fog), ground);

    // Fog between the layers
    float bank = fbm(vec2(q.x * 1.7 + uTime * 0.035 * (0.4 + hash11(id)) + s, q.y * 3.2), 3);
    c = mix(c, haze, smoothstep(0.36, 0.78, bank) * smoothstep(0.32, -0.42, q.y) * mix(0.42, 0.14, gold));

    if (abs(i - 5.0) < 0.5) {
      float d = stag(p - vec2(0.012, 0.258), 0.118);
      vec3 coat = mix(deep, vec3(0.2, 0.11, 0.06) * light, 0.45);
      coat += mix(vec3(0.3), uSunColor, gold) * smoothstep(-0.006, 0.0, d) * 0.3 * light;
      c = mix(c, coat, smoothstep(px, -px, d) * (0.62 + 0.26 * gold));
    }
  }

  // Rays fan out from the sun through the gaps in the foliage
  float a = atan(p.y - sun.y - 0.32, (p.x - sun.x) * 1.0);
  float shaft = n2(vec2(a * 17.0, uTime * 0.05)) * 0.6 + n2(vec2(a * 41.0 + 7.0, 3.0 - uTime * 0.04)) * 0.4;
  shaft = smoothstep(0.46, 0.82, shaft) * smoothstep(0.98, 0.5, p.y) * smoothstep(-0.12, 0.32, p.y);
  c += mix(vec3(0.72, 0.84, 0.84) * 0.26, uSunColor * 0.5, gold) * shaft * light * exp(-abs(p.x - sun.x) * 1.6);

  // Falling leaves in gold, floating particles in fog
  for (float k = 0.0; k < 3.0; k += 1.0) {
    float scale = 4.2 + k * 3.4;
    vec2 q = p * scale;
    float fall = uTime * (0.24 + 0.08 * k) + uTravel * (0.9 + 0.5 * k);
    q.y += fall;
    q.x += sin(uTime * 0.7 + floor(q.y) * 2.0 + k) * 0.32 - uWind * uTime * 0.1;
    vec2 h = hash22(floor(q) + k * 23.0);
    vec2 f = fract(q) - 0.5 - (h - 0.5) * 0.55;
    float spin = uTime * (1.0 + 2.0 * h.x) + h.y * 20.0;
    f = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * f;
    f.x /= 0.32 + 0.68 * abs(cos(spin * 0.7));
    float leaf = smoothstep(0.012, -0.012, length(f * vec2(1.0, 1.9)) - 0.068 + 0.02 * abs(f.x) * 8.0);
    vec3 tint = mix(vec3(1.0, 0.72, 0.16), vec3(0.9, 0.28, 0.07), h.y) * light;
    c = mix(c, tint, leaf * step(0.62, h.x) * gold * 0.95);
    float mote = exp(-pow(length(f) * 26.0, 2.0));
    c += mix(vec3(0.7, 0.8, 0.8), uSunColor, gold) * mote * step(h.x, 0.3) * 0.45 * light * exp(-r * 1.6);
  }
  return c;
}
`;
