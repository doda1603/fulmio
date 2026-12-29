/** Heat: a sea of sand with sharp crests, the air shimmers, a caravan passes by. */
export const DUNES = `
float dune(vec2 q, int detail) {
  vec2 w = q * 0.2;
  w.x += 0.55 * sin(w.y * 0.9 + 1.0) + (n2(w * 0.9) - 0.5) * 1.5;
  // Gentle windward side, steep lee side
  float f = fract(w.x * 0.42 + 0.12 * n2(w * 1.7));
  float a = f < 0.7 ? smoothstep(0.0, 0.7, f) : pow((1.0 - f) / 0.3, 1.35);
  float h = a * 1.5 * (0.55 + 0.75 * n2(vec2(w.y * 0.8, floor(w.x * 0.42) * 3.0 + 5.0)));
  vec2 v = ROT * q * 0.52 + 9.0;
  float g = fract(v.x * 0.5 + 0.3 * n2(v * 0.8));
  h += (g < 0.72 ? smoothstep(0.0, 0.72, g) : (1.0 - g) / 0.28) * 0.27;
  if (detail > 0) h += n2(q * 1.6) * 0.05;
  return h;
}

vec3 scene(vec2 p) {
  float hz = mix(0.56, 0.63, uScroll);
  float night = 1.0 - max(uDay, uDusk);
  float light = max(uDay, uDusk);
  // Shimmer over the hot sand
  float shimmer = exp(-abs(p.y - hz) * 21.0) * 0.0042 * uDay;
  vec2 o = p;
  p.x += shimmer * sin(p.y * 240.0 + uTime * 7.0) * n2(vec2(p.x * 9.0, uTime));
  p.y += shimmer * 0.8 * (n2(vec2(p.x * 32.0, uTime * 2.6)) - 0.5);
  float y = p.y - hz;
  vec2 sun = vec2(-0.075, hz + mix(0.035, 0.3, smoothstep(0.05, 0.7, uSunUp)));
  vec3 low = mix(mix(uSkyLow, vec3(1.0, 0.85, 0.62), 0.62), uSkyLow, night);
  vec3 c = mix(low, mix(uSkyMid, vec3(0.42, 0.68, 0.86), 0.3 * uDay), smoothstep(0.0, 0.26, y));
  c = mix(c, uSkyTop, smoothstep(0.12, 0.55, y));
  float r = length(p - sun);
  if (light > 0.02) {
    c = mix(c, vec3(1.0, 0.88, 0.62), clamp(exp(-r * 5.5) * 0.85 + exp(-r * 2.0) * 0.18, 0.0, 1.0) * light);
    c = mix(c, vec3(1.0, 0.985, 0.92), smoothstep(0.05, 0.037, r) * light);
  }
  c += vec3(0.9, 0.93, 1.0) * (stars(o, 25.0, uTime) + stars(o + 3.0, 50.0, uTime) * 0.5) * night * smoothstep(0.0, 0.1, y);

  vec3 ro = vec3(0.0, 3.0, uTravel * 1.9 + uTime * 0.035 * uCalm);
  vec3 rd = normalize(vec3(p.x * 1.15, y - 0.012, 0.72));
  vec3 sd = normalize(vec3(-0.78, mix(0.2, 0.55, smoothstep(0.05, 0.7, uSunUp)), 0.34));
  float t = 1.0;
  bool hit = false;
  if (rd.y < 0.02) {
    float last = t;
    for (int i = 0; i < 70; i++) {
      vec3 at = ro + rd * t;
      float gap = at.y - dune(at.xz, 0);
      if (gap < 0.0) {
        for (int j = 0; j < 6; j++) {
          float mid = 0.5 * (last + t);
          vec3 m = ro + rd * mid;
          if (m.y < dune(m.xz, 0)) t = mid; else last = mid;
        }
        hit = true;
        break;
      }
      last = t;
      t += gap * 0.42 + 0.012 * t;
      if (t > 90.0) break;
    }
  }
  if (hit) {
    vec3 at = ro + rd * t;
    float e = 0.02 + t * 0.0035;
    float h = dune(at.xz, 1);
    vec3 n = normalize(vec3(h - dune(at.xz + vec2(e, 0.0), 1), e, h - dune(at.xz + vec2(0.0, e), 1)));
    // Ripples across the wind, they disappear in the distance
    float wave = at.x * 15.0 + at.z * 5.0 + (n2(at.xz * 2.2) - 0.5) * 7.0;
    float near = smoothstep(13.0, 2.0, t);
    n = normalize(n + vec3(cos(wave) * 0.2, 0.0, cos(wave) * 0.07) * near * smoothstep(0.3, 0.8, n.y));
    float dif = clamp(dot(n, sd), 0.0, 1.0);
    // Shadows of the crests
    float shade = 1.0;
    float s = 0.16;
    for (int i = 0; i < 9; i++) {
      vec3 q = at + sd * s;
      shade = min(shade, 0.62 + 6.0 * (q.y - dune(q.xz, 0)) / s);
      s *= 1.62;
    }
    shade = clamp(shade, 0.0, 1.0);
    vec3 warm = mix(vec3(1.0, 0.63, 0.29), vec3(1.0, 0.5, 0.27), uDusk);
    vec3 cool = mix(vec3(0.46, 0.21, 0.2), vec3(0.3, 0.16, 0.3), uDusk);
    vec3 sand = mix(cool, warm, smoothstep(0.0, 0.62, dif * shade));
    sand = mix(sand, vec3(1.0, 0.83, 0.52), pow(dif * shade, 3.0) * 0.75);
    sand += mix(uSkyMid, vec3(0.6, 0.5, 0.6), 0.5) * 0.09 * n.y;
    float grit = hash22(floor(at.xz * 160.0)).x;
    sand *= 0.95 + 0.1 * grit * near;
    sand += vec3(1.0, 0.9, 0.7) * step(0.985, grit) * near * dif * shade * 0.6;
    sand *= mix(vec3(0.13, 0.17, 0.38), vec3(1.0), light);
    sand = mix(sand, mix(low, warm, 0.18) * mix(0.35, 1.0, light), 1.0 - exp(-t * t * 0.00042));
    c = sand;
    // Plumes of sand drift over the crests
    float blow = smoothstep(0.6, 0.86, n2(vec2(at.x * 0.7 - uTime * 1.1, at.z * 2.3))) * smoothstep(1.0, 1.9, h);
    c = mix(c, mix(low, warm, 0.3) * mix(0.3, 1.0, light), blow * 0.36);
  }

  // Caravan on a crest in the distance
  float walk = uTime * 0.0011 * uCalm;
  float line1 = hz - 0.004 + 0.005 * sin(p.x * 11.0 + 1.0);
  for (float k = 0.0; k < 6.0; k += 1.0) {
    float x = mod(0.12 - walk - k * 0.027 + halfW + 0.1, 2.0 * halfW + 0.2) - halfW - 0.1;
    vec2 q = p - vec2(x, line1 + 0.0009 * abs(sin(uTime * 2.0 + k * 1.3)));
    if (abs(q.x) > 0.02 || q.y > 0.034 || q.y < -0.004) continue;
    float bodyC = length((q - vec2(0.0, 0.0125)) * vec2(1.0, 1.75)) - 0.0068;
    bodyC = min(bodyC, length(q - vec2(0.0004, 0.0172)) - 0.0032);
    float leg = max(abs(abs(q.x + 0.0008 * sin(uTime * 4.0 + k)) - 0.0042) - 0.0007, abs(q.y - 0.005) - 0.0062);
    vec2 nq = q - vec2(-0.0068, 0.0135);
    float neck = max(abs(nq.x + nq.y * 0.42) - 0.00115, abs(nq.y - 0.003) - 0.0056);
    float head = length((q - vec2(-0.0108, 0.0218)) * vec2(0.72, 1.2)) - 0.0017;
    float rider = min(length(q - vec2(0.0012, 0.0262)) - 0.0016, max(abs(q.x - 0.0012) - 0.0021 + (q.y - 0.018) * 0.12, abs(q.y - 0.0215) - 0.0036));
    float d = min(min(bodyC, leg), min(neck, head));
    if (hash11(k * 2.0) > 0.3) d = min(d, rider);
    c = mix(c, vec3(0.16, 0.075, 0.07) * mix(0.3, 1.0, light), smoothstep(px, -px, d) * 0.95);
  }
  // Warm dust in the air
  float dust = fbm(vec2(p.x * 2.6 - uTime * 0.05, p.y * 6.5), 4);
  c = mix(c, low * mix(0.3, 1.0, light), smoothstep(0.5, 0.86, dust) * 0.2 * exp(-abs(y) * 5.0));
  return c;
}
`;
