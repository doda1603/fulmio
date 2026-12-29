/** Ice cave: scrolling glides the view through blue ice toward the snowed-in exit. */
export const ICE_CAVE = `
float scallop(vec3 q) {
  // Sharp ridges around smooth hollows, the way wind melts them into the ice
  float a = abs(n3(q * vec3(1.0, 1.0, 0.7)) * 2.0 - 1.0);
  float b = abs(n3(q * vec3(2.1, 2.1, 1.45) + 9.0) * 2.0 - 1.0);
  return sqrt(a + 0.004) * 0.72 + sqrt(b + 0.004) * 0.28;
}

vec3 scene(vec2 p) {
  float night = 1.0 - max(uDay, uDusk);
  float light = 0.32 + 0.68 * max(uDay, uDusk * 0.8);
  vec2 center = vec2(0.012 * sin(uTravel * 0.7), 0.52 + 0.02 * sin(uTravel * 0.5));
  vec2 d = p - center;
  d.y *= 0.82;
  float ang = atan(d.y, d.x);
  float r = length(d);
  vec2 dir = vec2(cos(ang), sin(ang));
  float mouth = mix(0.115, 0.2, uScroll) * (1.0 + 0.34 * (n2(dir * 1.7 + 4.0) - 0.5) + 0.12 * (n2(dir * 5.0 + 9.0) - 0.5));

  // The exit: bright day, mountains, dense driving snow
  vec3 air = mix(mix(uSkyLow, vec3(0.86, 0.94, 1.0), 0.55 * max(uDay, uDusk)), uSkyMid, smoothstep(0.45, 0.85, p.y) * 0.7);
  float far = 0.45;
  float amp = 0.075, freq = 7.0;
  for (int i = 0; i < 5; i++) {
    far += amp * (1.0 - abs(n2(vec2(p.x * freq + 3.0, 3.0)) * 2.0 - 1.0));
    amp *= 0.48;
    freq *= 2.1;
  }
  vec2 slope = rockSlope(vec2(p.x * 40.0, (far - p.y) * 34.0));
  vec3 hill = mix(uSkyMid * 0.85, vec3(0.93, 0.97, 1.0) * (0.35 + 0.65 * light), clamp(0.52 + dot(slope, vec2(0.9, -0.7)), 0.0, 1.0));
  vec3 c = mix(air, mix(hill, air, 0.42), smoothstep(px, -px, p.y - far));
  float near = 0.425 + 0.02 * n2(vec2(p.x * 14.0, 1.0));
  c = mix(c, vec3(0.9, 0.95, 1.0) * (0.3 + 0.68 * light), smoothstep(px, -px, p.y - near));
  for (float k = 0.0; k < 7.0; k += 1.0) {
    float x = (hash11(k * 2.1 + uSeed) - 0.5) * 0.42;
    float h = 0.04 + 0.05 * hash11(k * 4.7);
    float a = conifer(p - vec2(x, near - 0.004), h, h * 0.24, hash11(k));
    c = mix(c, mix(vec3(0.1, 0.2, 0.3), vec3(0.8, 0.88, 0.96), 0.35) * (0.3 + 0.7 * light), a);
  }
  c = mix(c, vec3(1.0) * (0.45 + 0.55 * light), flakes(p * 1.6, 0.5 + 0.5 * uAmount, 0.9) * 0.9);

  // Walls: position on the tube, normal from the height of the hollows
  float depth = 0.23 / max(r, 0.02);
  float along = depth * 1.5 + uTravel * 1.25 + uTime * 0.012 * uCalm;
  vec3 at = vec3(dir * 2.6, along);
  float wall = smoothstep(mouth - 0.004, mouth + 0.006, r + (scallop(at * 1.3) - 0.5) * 0.02);
  if (wall > 0.0) {
    float e = 0.05;
    float h = scallop(at);
    vec2 side = vec2(-dir.y, dir.x);
    float hx = scallop(at + vec3(side * e, 0.0)) - h;
    float hz = scallop(at + vec3(0.0, 0.0, e)) - h;
    vec3 n = normalize(vec3(-hx * 7.0, -hz * 7.0, 1.0));
    float close = smoothstep(mouth, 0.62, r);
    // Light from the exit grazes the hollows; thin ice lets it shine through
    float rake = clamp(0.42 + n.y * 0.75, 0.0, 1.0);
    float thin = smoothstep(0.38, 0.75, fbm3(at * 0.55 + 3.0, 3) + dir.y * 0.14 + 0.05);
    float ridge = smoothstep(0.24, 0.02, h);
    vec3 deep = vec3(0.004, 0.075, 0.17);
    vec3 blue = vec3(0.015, 0.36, 0.66);
    vec3 cyan = vec3(0.38, 0.87, 0.97);
    vec3 ice = mix(deep, blue, rake * (0.62 + 0.5 * thin));
    ice = mix(ice, cyan, pow(rake, 2.2) * (0.3 + 0.55 * thin) * (1.0 - close * 0.42));
    ice += cyan * thin * 0.18 * (0.4 + 0.6 * h);
    ice = mix(ice, vec3(0.86, 0.97, 1.0), ridge * (0.4 - 0.2 * close));
    float glint = pow(clamp(dot(n, normalize(vec3(0.25, 0.75, 0.62))), 0.0, 1.0), 26.0);
    ice += vec3(0.85, 0.97, 1.0) * glint * 0.75;
    ice *= (0.36 + 0.64 * light) * mix(1.25, 0.5, close * close);
    // Glow of the opening on the ice all around
    ice += mix(cyan, vec3(1.0), 0.45) * exp(-(r - mouth) * 13.0) * 0.5 * light;
    // Trapped air bubbles and cracks
    float bubble = smoothstep(0.83, 0.95, n3(at * 9.0)) * 0.22;
    ice += cyan * bubble;

    // Floor: a snowdrift reaches in from the exit, with a clear edge against the ice
    float edge = 0.215 + 0.32 * (0.5 - 0.5 * cos(clamp(abs(p.x) * 5.4, 0.0, 3.1416))) + 0.028 * (n2(vec2(p.x * 9.0 + uTravel * 0.6, along * 0.7)) - 0.5);
    float top1 = center.y - mouth * 0.92;
    float bank = mix(top1, edge, smoothstep(0.0, mouth * 1.5, abs(p.x)));
    float ground = smoothstep(px * 2.0, -px * 2.0, p.y - bank) * step(dir.y, 0.2);
    float dz = 0.05 / max(bank + 0.05 - p.y, 0.012);
    vec2 g = vec2(p.x * dz * 7.0, dz * 3.0 + uTravel * 1.1);
    float duneA = fbm(g * vec2(0.8, 1.3), 4);
    float duneB = fbm(g * vec2(0.8, 1.3) + vec2(0.05, 0.16), 4);
    float slopeS = clamp(0.5 + (duneB - duneA) * 4.6, 0.0, 1.0);
    vec3 snow = mix(vec3(0.06, 0.26, 0.5), vec3(0.8, 0.94, 1.0), slopeS * (0.55 + 0.45 * exp(-(r - mouth) * 4.0)) + 0.32 * exp(-(r - mouth) * 9.0));
    snow *= (0.26 + 0.74 * light) * mix(1.06, 0.66, close);
    vec2 sg = p * 130.0;
    vec2 sh = hash22(floor(sg));
    snow += vec3(1.0) * step(0.9, sh.x) * pow(0.5 + 0.5 * sin(uTime * 2.0 + sh.y * 40.0 + p.x * 20.0), 16.0) * exp(-dot(fract(sg) - 0.5, fract(sg) - 0.5) * 22.0) * 0.8;
    ice = mix(ice, snow, ground);

    // Lantern: warm light against the blue, strongest at night
    vec2 lamp = vec2(-0.095, 0.262);
    float warm = exp(-length((p - lamp) * vec2(1.0, 1.15)) * 8.5) * (0.6 + 0.75 * night + 0.3 * uDusk);
    warm *= 0.93 + 0.07 * sin(uTime * 7.3) * sin(uTime * 4.1);
    ice += vec3(1.0, 0.52, 0.16) * warm * (0.45 + 0.75 * rake + 0.3 * ground);
    c = mix(c, ice, wall);
    vec2 l = p - lamp;
    float body = smoothstep(px, -px, max(abs(l.x) - 0.0095, abs(l.y) - 0.0145));
    float roof = smoothstep(px, -px, max(abs(l.x) - 0.0125 + max(0.0, l.y - 0.0145) * 1.1, abs(l.y - 0.0185) - 0.004));
    float foot = smoothstep(px, -px, max(abs(l.x) - 0.0125, abs(l.y + 0.0165) - 0.0025));
    float grip = smoothstep(px * 1.4, 0.0, abs(length(l - vec2(0.0, 0.026)) - 0.0075) - 0.0004) * step(0.024, l.y);
    c = mix(c, vec3(1.0, 0.83, 0.42), body);
    c = mix(c, vec3(1.0, 0.98, 0.85), exp(-length(l * vec2(1.7, 1.0) + vec2(0.0, 0.002)) * 170.0));
    c = mix(c, vec3(0.05, 0.05, 0.07), max(max(roof, foot), max(grip, smoothstep(px, 0.0, abs(l.x) - 0.0004) * body)));
  }

  // Icicles at the rim of the opening
  for (float k = 0.0; k < 15.0; k += 1.0) {
    float x = (k - 7.0) * 0.021 + 0.01 * hash11(k * 3.0);
    float topY = center.y + sqrt(max(0.0, mouth * mouth - x * x)) / 0.82;
    if (abs(x) > mouth * 0.92) continue;
    float len = 0.022 + 0.06 * hash11(k * 7.1 + 1.0);
    vec2 q = p - vec2(center.x + x, topY + 0.02);
    float t = -q.y / (len + 0.02);
    if (t < 0.0 || t > 1.0) continue;
    float w = 0.0058 * pow(1.0 - t, 0.75) * (1.0 + 0.16 * sin(t * 24.0 + k));
    float a = smoothstep(px, -px, abs(q.x) - w);
    vec3 col = mix(vec3(0.16, 0.6, 0.85), vec3(0.93, 0.99, 1.0), smoothstep(-0.2, 0.9, q.x / w + 0.35)) * (0.42 + 0.6 * light);
    c = mix(c, col, a * 0.92);
  }
  // Single flakes drift all the way in to us
  c = mix(c, vec3(0.92, 0.97, 1.0) * (0.4 + 0.6 * light), flakes(p * 0.8 + 3.0, uAmount * 0.28, 0.42) * 0.62);
  return c;
}
`;
