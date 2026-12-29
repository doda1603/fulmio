/**
 * Waterfall between basalt columns: while scrolling, the view plunges with the water from the
 * edge down into the pool. The more it rains, the wider it falls.
 */
export const WATERFALL = `
const float BRINK = 2.62;

float fallCurtain(float x, float drop, float w, float seed) {
  // Smooth at the top, the stream tears apart further down
  float phase = sqrt(max(drop, 0.0)) * 5.2 - uTime * 1.55;
  float a = n2(vec2(x / w * 7.0 + seed, phase * 1.3));
  float b = n2(vec2(x / w * 19.0 + seed * 2.0, phase * 2.4 + 5.0));
  float c = n2(vec2(x / w * 47.0 + seed * 3.0, phase * 4.6 + 9.0));
  return a * 0.42 + b * 0.36 + c * 0.22;
}

/** Columns of one step: lower edge of the column, position within the column, random value */
vec3 column(float x, float tier) {
  float w = mix(0.036, 0.022, tier * 0.28);
  float shift = tier * 0.37 + 0.13;
  float id = floor(x / w + shift);
  float r = hash11(id * 1.9 + tier * 51.0);
  return vec3(id, fract(x / w + shift), r);
}

vec3 cliff(vec2 q, float light, vec3 sky) {
  float side = abs(q.x);
  float lip = 0.0;
  vec3 c = vec3(0.012, 0.022, 0.026);
  float shadow = 1.0;
  bool found = false;
  for (int k = 0; k < 5 && !found; k++) {
    float tier = float(k);
    vec3 col = column(q.x * (1.0 + tier * 0.06), tier);
    float arch = 0.18 * smoothstep(0.05, 0.6, side);
    float edge = 2.18 - tier * 0.5 - col.z * 0.17 - arch * (1.0 + tier * 0.35);
    if (k == 4) edge = -1.0;
    if (q.y > edge) {
      float f = col.y;
      // Hexagon: three visible faces
      float face = f < 0.3 ? 0.62 : f < 0.72 ? 1.0 : 0.42;
      if (q.x > 0.0) face = f < 0.28 ? 0.42 : f < 0.7 ? 1.0 : 0.62;
      float grain = n2(vec2(q.x * 210.0, q.y * 9.0 + col.x)) * 0.5 + n2(vec2(q.x * 60.0, q.y * 34.0)) * 0.5;
      float crack = smoothstep(0.03, 0.0, abs(fract(q.y * (3.2 + col.z * 2.0) + col.z * 7.0) - 0.5) * 0.3);
      vec3 stone = mix(vec3(0.055, 0.07, 0.085), vec3(0.4, 0.41, 0.4), face * (0.45 + 0.55 * grain));
      stone *= (0.74 + 0.4 * col.z) * (1.0 - crack * 0.3) * (1.0 - tier * 0.13);
      stone *= smoothstep(0.0, 0.05, f) * smoothstep(1.0, 0.95, f) * 0.55 + 0.45;
      // Moss on ledges and in the damp by the water
      float wet = exp(-side * 5.0);
      float patch1 = fbm(vec2(q.x * 13.0, q.y * 7.0 + tier * 3.0), 3) + wet * 0.12 + 0.13 * smoothstep(0.1, 0.0, q.y - edge);
      float tufts = n2(vec2(q.x * 150.0, q.y * 95.0)) * 0.6 + n2(vec2(q.x * 330.0, q.y * 210.0)) * 0.4;
      float moss = smoothstep(0.53, 0.62, patch1 + (tufts - 0.5) * 0.3);
      vec3 green = mix(vec3(0.04, 0.12, 0.03), vec3(0.44, 0.62, 0.15), tufts * (0.45 + 0.55 * face));
      stone = mix(stone, green, moss * 0.9);
      stone += sky * wet * pow(grain, 5.0) * face * 0.7;
      float ao = k == 0 ? 1.0 : 0.3 + 0.7 * smoothstep(0.0, 0.26, shadow);
      c = stone * ao * light;
      found = true;
    } else {
      shadow = edge - q.y;
    }
  }
  return c;
}

float fern(vec2 q, float len, float lean) {
  float t = clamp(q.y / len, 0.0, 1.0);
  float x = q.x - lean * t * t;
  if (q.y < 0.0 || q.y > len) return 0.0;
  float stem = smoothstep(px, -px, abs(x) - 0.0012);
  float reach = len * 0.3 * sin(3.14159 * pow(t, 0.62)) + 0.001;
  float leaf = abs(fract((q.y - abs(x) * 0.6) / (len * 0.052)) - 0.5);
  float frond = step(abs(x), reach) * smoothstep(0.42, 0.3, leaf + abs(x) / reach * 0.16);
  return max(stem, frond);
}

vec3 scene(vec2 p) {
  float fallen = smoothstep(0.0, 0.93, uScroll);
  float camera = mix(1.86, 0.0, fallen);
  vec2 q = vec2(p.x, p.y + camera);
  float light = 0.2 + 0.8 * max(uDay, uDusk * 0.75);
  vec3 sky = mix(uSkyMid, uSkyLow, 0.55);
  float width = (0.05 + 0.035 * uAmount) * mix(1.0, 1.5, smoothstep(0.3, 0.9, halfW));

  // At the top a strip of sky with forest on the edge
  float brink = BRINK - 0.05 * smoothstep(0.14, 0.0, abs(q.x)) + 0.05 * (n2(vec2(q.x * 7.0, 2.0)) - 0.5);
  vec3 c = cliff(q, light, sky);
  c *= 1.0 - 0.42 * smoothstep(0.12, 0.9, abs(q.x));
  if (q.y > brink - 0.16) {
    float y = q.y - brink;
    vec3 air = mix(uSkyLow, uSkyMid, smoothstep(0.0, 0.5, y));
    air = mix(air, uSkyTop, (0.3 + 0.4 * fbm(vec2(q.x * 3.0 - uTime * 0.03, y * 6.0), 4)) * 0.8);
    float turf = smoothstep(px * 2.0, -px * 2.0, y + 0.02 * n2(vec2(q.x * 90.0, 1.0)));
    vec3 grass = mix(vec3(0.05, 0.12, 0.05), vec3(0.24, 0.4, 0.13), n2(vec2(q.x * 60.0, q.y * 30.0))) * light;
    c = mix(air, mix(c, grass, smoothstep(-0.13, -0.02, y + 0.05 * n2(vec2(q.x * 26.0, 5.0)))), turf);
    float base = floor(q.x / 0.05);
    for (float k = -1.0; k <= 1.0; k += 1.0) {
      float id = base + k;
      float r = hash11(id * 1.7 + 3.0);
      if (abs(id * 0.05 + 0.025) < width + 0.05) continue;
      float h = 0.15 + 0.13 * r;
      float a = conifer(vec2(q.x - (id + 0.5 + (r - 0.5) * 0.6) * 0.05, y + 0.02), h, h * 0.21, r);
      c = mix(c, vec3(0.03, 0.075, 0.06) * (0.4 + light * 0.7) + sky * 0.05, a);
    }
  }

  // Narrow side falls on wide images
  float drop = brink - 0.03 - q.y;
  vec3 white = mix(vec3(0.62, 0.74, 0.86), vec3(0.95, 0.985, 1.0), light) * (0.34 + 0.66 * light);
  for (float k = 0.0; k < 5.0; k += 1.0) {
    float at = k < 1.0 ? 0.0 : (mod(k, 2.0) < 0.5 ? -1.0 : 1.0) * (0.2 + 0.17 * k + 0.05 * hash11(k));
    float w = k < 1.0 ? width : 0.011 + 0.01 * hash11(k * 3.0) + 0.008 * uAmount;
    w *= 1.0 + 0.42 * drop * (k < 1.0 ? 0.55 : 0.8);
    float x = q.x - at - 0.012 * sin(q.y * 3.0 + k * 2.0);
    if (abs(x) > w * 1.7 || drop < -0.02) continue;
    float n = fallCurtain(x, drop + 0.02, w, k * 13.0 + 1.0);
    float body = smoothstep(1.12, 0.5, abs(x) / w + (n - 0.5) * (0.35 + 0.5 * min(drop, 1.6)));
    float bright = 0.4 + 0.78 * smoothstep(0.22, 0.7, n) * (0.72 + 0.28 * smoothstep(1.0, 0.0, abs(x) / w));
    vec3 water = mix(vec3(0.16, 0.36, 0.42) * light, white, clamp(bright, 0.0, 1.0));
    c = mix(c, water, body * (k < 1.0 ? 0.95 : 0.72) * smoothstep(-0.02, 0.02, drop));
  }

  // Pool: the fall is reflected in it, wet boulders in front
  float shore = 0.235;
  if (q.y < shore) {
    float d = (shore - q.y) / shore;
    float ring = sin(length(vec2(q.x * 1.0, (q.y - shore) * 3.2)) * 90.0 - uTime * 5.0) * exp(-abs(q.x) * 5.0);
    float rip = n2(vec2(q.x * 16.0 / (0.25 + d), d * 18.0 - uTime * 0.9)) - 0.5;
    vec3 pool = mix(vec3(0.06, 0.2, 0.21), vec3(0.015, 0.075, 0.085), d) * (0.4 + light);
    float gleam = smoothstep(width * 2.6, 0.0, abs(q.x + rip * 0.06));
    pool += white * gleam * (0.36 - 0.3 * d) * (0.75 + rip) + sky * max(0.0, ring) * 0.05 + sky * rip * 0.1;
    c = mix(c, pool, smoothstep(shore, shore - 0.01, q.y));
  }

  // Spray rises from the pool and clings to the stream
  float roll = fbm(vec2(q.x * 5.5 + sin(uTime * 0.13) * 0.3, q.y * 5.0 - uTime * 0.22), 4);
  float cloud = smoothstep(0.62, 0.02, abs(q.y - 0.27) * (q.y > 0.27 ? 1.0 : 2.6) + abs(q.x) * 0.75 - (roll - 0.5) * 0.65);
  c = mix(c, white * 0.96, cloud * 0.72);
  // Where the stream hits, the water boils white
  float boil = fbm(vec2(q.x * 26.0, q.y * 30.0 - uTime * 1.6), 4);
  float splash = smoothstep(1.0, 0.1, length(vec2(q.x / (width * 2.3), (q.y - shore - 0.012) / 0.07)) - (boil - 0.45) * 1.7);
  c = mix(c, vec3(0.94, 0.98, 1.0) * (0.36 + 0.64 * light), splash * 0.92);
  float breath = exp(-pow(abs(q.x) / (width * 3.4), 1.4)) * smoothstep(0.35, 0.72, fbm(vec2(q.x * 9.0, q.y * 3.0 + uTime * 0.5), 3));
  c = mix(c, white, breath * 0.26 * smoothstep(0.1, 0.8, drop));

  // Shafts of light and the rainbow in the spray
  float beam = smoothstep(0.52, 0.86, n2(vec2((q.x + q.y * 0.42) * 7.0, uTime * 0.05))) * uDay;
  c += uSunColor * beam * 0.085 * smoothstep(0.1, 1.0, q.y);
  float r = (length(p - vec2(-0.04, 0.05 - (1.0 - fallen) * 1.2)) - 0.36) / 0.024;
  if (r > -0.4 && r < 1.4 && uDay > 0.1) {
    vec3 bow = clamp(vec3(1.4 - abs(r - 0.95) * 3.0, 1.35 - abs(r - 0.5) * 3.0, 1.3 - abs(r - 0.08) * 3.0), 0.0, 1.0);
    c += bow * 0.2 * uDay * fallen * smoothstep(0.14, 0.32, p.y) * (0.6 + 0.6 * roll) * smoothstep(-0.4, 0.0, r) * smoothstep(1.4, 0.9, r);
  }

  // Boulders and ferns in the foreground
  if (q.y < 0.2) {
    float rock = 0.03 + 0.16 * smoothstep(0.05, 0.3, abs(q.x)) * (0.55 + 0.75 * n2(vec2(q.x * 11.0, 9.0))) + 0.012 * n2(vec2(q.x * 60.0, 2.0));
    vec3 f = facet(vec2(q.x * 9.0, q.y * 9.0));
    vec3 stone = mix(vec3(0.05, 0.065, 0.07), vec3(0.19, 0.22, 0.22), clamp(0.5 + dot(f.xy, vec2(-sign(q.x), 0.9)), 0.0, 1.0)) * (0.3 + 0.8 * light);
    float moss = smoothstep(0.045, 0.0, rock - q.y + 0.03 * n2(q * 40.0) - 0.02);
    stone = mix(stone, mix(vec3(0.09, 0.2, 0.05), vec3(0.36, 0.55, 0.13), n2(q * 90.0)) * (0.25 + 0.8 * light), moss);
    c = mix(c, stone, smoothstep(px, -px, q.y - rock));
  }
  for (float k = 0.0; k < 10.0; k += 1.0) {
    float s = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
    vec2 root = vec2(s * (halfW - 0.005 - 0.05 * hash11(k * 2.3)), -0.03 + 0.01 * k - (1.0 - fallen) * 1.4);
    float sway = 0.03 * sin(uTime * (0.7 + 0.2 * hash11(k)) + k) * uCalm;
    float a = (0.15 + 0.5 * hash11(k * 5.1)) * -s;
    vec2 d = p - root;
    vec2 e = vec2(d.x * cos(a) - d.y * sin(a) * -1.0, d.y * cos(a) - d.x * sin(a));
    e = vec2(d.x * cos(a) - d.y * sin(-a), d.x * sin(-a) + d.y * cos(a));
    float leaf = fern(e, 0.17 + 0.1 * hash11(k * 3.7), (sway - s * 0.06));
    c = mix(c, mix(vec3(0.015, 0.05, 0.03), vec3(0.1, 0.26, 0.09), hash11(k)) * (0.3 + 0.8 * light), leaf);
  }

  c += (sky * 0.6 + 0.1) * rainLines(p, uAmount * 0.7) * (0.16 + 0.22 * uAmount);
  return c;
}
`;
