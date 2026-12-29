/** Supercell: a rotating storm tower over the plain, lit from inside, with lightning. */
export const SUPERCELL = `
const vec3 AXIS = vec3(0.35, 0.0, 9.4);

float stormRadius(float y) {
  // The wall cloud at the bottom, then the spreading bell, the anvil on top
  float bell = 2.05 + 2.5 * smoothstep(1.35, 3.6, y) + 5.0 * smoothstep(4.2, 6.6, y);
  float wall = 1.05 * smoothstep(0.62, 0.95, y);
  float r = mix(wall, bell, smoothstep(1.22, 1.6, y));
  // Twisted steps as in a stack of plates
  float saw = fract(y * 1.55 + 0.1);
  float steps = smoothstep(0.0, 0.16, saw) * (1.0 - saw);
  return r + (0.85 * steps - 0.3) * smoothstep(1.2, 1.7, y) * smoothstep(5.4, 3.4, y);
}

float storm(vec3 q, int octaves) {
  vec3 d = q - AXIS;
  float r = length(d.xz);
  float shape = stormRadius(q.y) - r;
  if (shape < -1.0) return 0.0;
  float ang = uTime * 0.11 * uCalm + 1.9 / (0.7 + r * 0.45) + q.y * 0.35;
  float s = sin(ang), c = cos(ang);
  vec3 w = vec3(d.x * c - d.z * s, q.y * 2.7, d.x * s + d.z * c);
  float n = fbm3(w * vec3(1.05, 1.0, 1.05) + 7.0, octaves);
  return clamp((shape + (n - 0.55) * 1.5) * 2.4, 0.0, 1.0);
}

float boltShape(vec2 p, float seed, float x, float top, float bottom, float spread) {
  if (p.y > top || p.y < bottom) return 0.0;
  float t = (top - p.y) / (top - bottom);
  float bend = (fbm(vec2(p.y * 9.0, seed), 4) - 0.5) * 0.24 * spread + (n2(vec2(p.y * 60.0, seed + 3.0)) - 0.5) * 0.013;
  float d = abs(p.x - x - bend * smoothstep(0.0, 0.25, t));
  float core = exp(-d / (px * 1.25)) + exp(-d * 34.0) * 0.4;
  for (float k = 0.0; k < 4.0; k += 1.0) {
    float from = top - (0.16 + 0.2 * k * hash11(seed + k)) * (top - bottom);
    if (p.y > from) continue;
    float reach = (from - p.y);
    float len = 0.07 + 0.09 * hash11(seed * 1.7 + k);
    float side = hash11(seed + k * 9.0) > 0.5 ? 1.0 : -1.0;
    float b0 = (fbm(vec2(from * 9.0, seed), 4) - 0.5) * 0.24 * spread * smoothstep(0.0, 0.25, (top - from) / (top - bottom));
    float dx = p.x - x - b0 - side * reach * 0.9 - (n2(vec2(p.y * 42.0, seed + k * 5.0)) - 0.5) * 0.02;
    core += exp(-abs(dx) / (px * 0.9)) * 0.55 * smoothstep(len, 0.0, reach);
  }
  return core * smoothstep(top, top - 0.05, p.y);
}

vec3 scene(vec2 p) {
  float hz = 0.25 + lift(0.1);
  float light = max(uDay, uDusk * 0.7);
  vec3 dark = mix(vec3(0.035, 0.045, 0.085), vec3(0.12, 0.17, 0.21), light);
  vec3 teal = mix(vec3(0.06, 0.12, 0.2), vec3(0.24, 0.45, 0.43), light);
  vec3 strip = mix(vec3(0.16, 0.2, 0.36), mix(vec3(0.93, 0.85, 0.6), vec3(1.0, 0.58, 0.32), uDusk), light);
  float y = p.y - hz;

  // Sky below the anvil: a bright strip at the horizon, mammatus clouds above it
  vec3 c = mix(strip, teal, smoothstep(0.0, 0.17, y));
  c = mix(c, dark * 0.95, smoothstep(0.08, 0.42, y));
  float persp = 1.0 / (max(y, 0.0) + 0.12);
  vec2 m = vec2(p.x * persp * 1.5 + uTime * 0.012, persp * 1.3 + uTravel * 0.2);
  float bags = 1.0 - abs(n2(m * 2.1 + fbm(m, 3) * 1.6) * 2.0 - 1.0);
  c += teal * (bags - 0.45) * 0.34 * smoothstep(0.1, 0.4, y) * (0.5 + light);

  vec3 ro = vec3(0.0, 0.35, uTravel * 0.32);
  vec3 rd = normalize(vec3(p.x * 1.5, y * 1.32, 1.0));
  float glowAt = 2.0 + 2.4 * hash11(uFlashX * 7.0);
  vec3 flashPos = AXIS + vec3(uFlashX * 2.6, glowAt, -1.0);
  vec4 sum = vec4(0.0);
  if (y > -0.02) {
    float t = 4.4 + dither() * 0.2;
    for (int i = 0; i < 52; i++) {
      if (t > 15.0 || sum.a > 0.98) break;
      vec3 q = ro + rd * t;
      float den = storm(q, 4);
      if (den > 0.01) {
        // Light comes in low from the left beneath the anvil
        float dif = clamp((den - storm(q + vec3(-0.42, -0.24, -0.3), 3)) * 1.15, 0.0, 1.0);
        float h = smoothstep(0.8, 5.0, q.y);
        // Below each step lies shadow, the edge above it catches the low light
        float saw = fract(q.y * 1.55 + 0.1);
        float ledge = smoothstep(0.0, 0.2, saw) * smoothstep(0.95, 0.35, saw);
        vec3 col = mix(dark * 0.42, dark * 0.6 + teal * 0.22, h);
        col *= 0.5 + 0.75 * ledge;
        col = mix(col, mix(strip, vec3(0.7, 0.84, 0.82), 0.3 + 0.5 * h), dif * dif * (0.86 - 0.6 * h) * (0.35 + 0.75 * ledge) * (0.3 + 0.7 * light));
        col += strip * 0.17 * smoothstep(1.7, 0.7, q.y) * light;
        float fd = length(q - flashPos);
        col += vec3(0.78, 0.74, 1.0) * uFlash * (1.2 * exp(-fd * 1.05) + 0.05) * (0.5 + 0.7 * dif);
        float a = den * 0.5;
        sum += vec4(col * a, a) * (1.0 - sum.a);
      }
      t += 0.2;
    }
  }
  c = c * (1.0 - sum.a) + sum.rgb;

  // Curtain of rain next to the wall cloud
  float shaft = smoothstep(0.03, 0.12, p.x) * smoothstep(0.42, 0.2, p.x) * smoothstep(-0.005, 0.02, y) * smoothstep(0.2, 0.07, y);
  float streak = 0.55 + 0.45 * n2(vec2(p.x * 70.0 - y * 26.0, uTime * 0.8 + y * 2.0));
  c = mix(c, mix(dark * 1.5, teal, 0.5), shaft * streak * 0.8);

  // Lightning from the wall cloud to the ground
  if (uFlash > 0.08) {
    float x = uFlashX * 0.17 + 0.02;
    float b = boltShape(p, floor(uFlashX * 91.0) + 3.0, x, hz + 0.21, hz + 0.004, 1.0);
    c += vec3(0.86, 0.84, 1.0) * b * uFlash * 1.25;
    c += vec3(0.5, 0.48, 0.8) * uFlash * 0.07;
  }

  // Plain with a road running toward the tower
  if (y < 0.004) {
    float d = max(-y, 0.0004);
    float z = 0.055 / d;
    vec2 g = vec2(p.x * z * 9.0, z + uTravel * 1.6);
    float crop = n2(vec2(g.x * 1.1, g.y * 3.2)) * 0.5 + n2(vec2(g.x * 7.0, g.y * 13.0)) * 0.5;
    float sway = n2(vec2(g.x * 0.5 - uTime * 0.5, g.y * 0.9 + uTime * 0.2));
    vec3 field = mix(vec3(0.13, 0.12, 0.06), vec3(0.42, 0.36, 0.16), crop) * (0.24 + 0.72 * light);
    field *= 0.7 + 0.55 * sway;
    field = mix(field, strip * 0.5, exp(-d * 42.0) * 0.55);
    float road = abs(p.x + 0.015 * sin(z * 0.6)) / d;
    float lane = smoothstep(0.62, 0.55, road);
    vec3 tar = vec3(0.09, 0.095, 0.115) * (0.45 + light) + strip * 0.1 * n2(vec2(road * 6.0, g.y * 9.0));
    float dash = smoothstep(0.03, 0.02, road) * step(0.45, fract(g.y * 0.9));
    float edge = smoothstep(0.025, 0.012, abs(road - 0.5));
    tar = mix(tar, vec3(0.85, 0.8, 0.62) * (0.3 + 0.6 * light), max(dash, edge * 0.55));
    field = mix(field, tar, lane);
    field += vec3(0.6, 0.58, 0.9) * uFlash * 0.24 * exp(-d * 5.0);
    c = mix(c, field, smoothstep(0.002, -0.002, y));
  }
  // Wind turbine and farmstead on the horizon
  vec2 w = p - vec2(-0.135, hz);
  float mast = smoothstep(px, -px, abs(w.x) - 0.0011 - max(0.0, 0.03 - w.y) * 0.09) * step(0.0, w.y) * step(w.y, 0.052);
  vec2 hub = w - vec2(0.0, 0.052);
  float ha = atan(hub.y, hub.x) + uTime * 2.4;
  float blades = smoothstep(px * 1.2, -px, length(hub) - 0.0125) * smoothstep(-0.15, 0.25, sin(ha * 7.0));
  vec2 barn = p - vec2(-0.168, hz);
  float house = smoothstep(px, -px, max(abs(barn.x) - 0.014, barn.y - min(0.02, 0.028 - abs(barn.x) * 0.7))) * step(-0.002, barn.y);
  c = mix(c, vec3(0.03, 0.035, 0.05), max(max(mast, blades * 0.85), house));
  c = mix(c, vec3(1.0, 0.76, 0.36), smoothstep(px, -px, max(abs(barn.x - 0.004) - 0.0026, abs(barn.y - 0.009) - 0.003)));

  c += (teal * 0.5 + 0.06) * rainLines(p, uAmount * 0.55) * 0.3 * uAmount;
  return c;
}
`;
