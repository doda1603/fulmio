/**
 * Sea of clouds: a flight over the solid cover, peaks stick out, balloons drift past.
 * The clouds are a real volume through which the view marches step by step.
 */
export const CLOUD_SEA = `
float cloudDensity(vec3 q, int octaves) {
  vec3 w = q * vec3(0.95, 1.25, 0.95) + vec3(uTime * 0.035 * (0.4 + uWind), 0.0, 0.0);
  float base = fbm3(w, octaves);
  float swell = n2(q.xz * 0.33 + 3.0);
  return clamp((base * 2.15 + swell * 0.85 - 1.62 - q.y * 1.2) * 2.6, 0.0, 1.0);
}

float peakHeight(float x, float layer) {
  float s = layer * 17.0 + 4.0;
  float big = 1.9 * exp(-pow((x + 0.75 - layer * 2.6) * 0.62, 2.0)) + 1.25 * exp(-pow((x - 3.4 + layer * 1.2) * 0.45, 2.0))
    + 1.1 * exp(-pow((x + 5.4) * 0.4, 2.0)) + 1.3 * exp(-pow((x - 9.0) * 0.3, 2.0)) + 1.2 * exp(-pow((x + 11.0) * 0.3, 2.0));
  float rough = 0.0, a = 0.42, f = 1.05;
  for (int i = 0; i < 5; i++) {
    rough += a * (1.0 - abs(n2(vec2(x * f + s, s)) * 2.0 - 1.0));
    a *= 0.52;
    f *= 2.1;
  }
  return -0.95 + big * (0.62 + rough * 0.62) + rough * 0.35;
}

vec3 airAbove(vec2 p, float hz, vec2 sun) {
  float y = p.y - hz;
  vec3 c = mix(uSkyLow, uSkyMid, smoothstep(-0.02, 0.2, y));
  c = mix(c, uSkyTop, smoothstep(0.12, 0.5, y));
  float d = length(p - sun);
  if (uDay > 0.02 || uDusk > 0.02) {
    float rays = sunRays(p - sun, uTime);
    c = mix(c, uGlow, clamp(exp(-d * 4.2) * 0.75 + exp(-d * 7.0) * rays, 0.0, 1.0) * max(uDay, uDusk));
    c = mix(c, vec3(1.0, 0.985, 0.94), smoothstep(0.036, 0.026, d) * max(uDay, uDusk));
  }
  float night = 1.0 - max(uDay, uDusk);
  if (night > 0.01) {
    c += vec3(0.85, 0.9, 1.0) * (stars(p, 24.0, uTime) + stars(p + 3.7, 47.0, uTime * 1.3) * 0.5) * night * smoothstep(0.02, 0.2, y);
    c += vec3(0.5, 0.62, 1.0) * exp(-d * 6.0) * 0.4 * night;
    vec4 m = moonDisc(p, sun, 0.045);
    c = mix(c, m.rgb, m.a * night);
  }
  return c;
}

vec3 balloon(vec2 q, float r, vec3 a, vec3 b, float glow, out float alpha) {
  vec2 e = q / r;
  float bag = e.y > 0.0 ? length(e) : length(vec2(e.x * (1.0 - e.y * 0.32), e.y * 0.78));
  alpha = smoothstep(1.0 + px / r, 1.0 - px / r, bag) * step(-1.32, e.y);
  float gore = e.x / max(0.12, sqrt(max(0.0, 1.0 - e.y * e.y * 0.8)));
  float stripe = smoothstep(-0.2, 0.2, sin(asin(clamp(gore, -0.99, 0.99)) * 6.0));
  vec3 c = mix(a, b, stripe);
  c *= 0.62 + 0.5 * smoothstep(1.0, -0.6, e.x * 0.7 - e.y * 0.5 + 0.2);
  c += vec3(1.0, 0.62, 0.22) * glow * exp(-length(e + vec2(0.0, 0.9)) * 1.5) * 0.9;
  float basket = smoothstep(px, -px, max(abs(q.x) - r * 0.17, abs(q.y + r * 1.72) - r * 0.13));
  float ropes = smoothstep(px, -px, abs(abs(q.x) - mix(r * 0.17, r * 0.34, clamp((q.y + r * 1.6) / (r * 0.4), 0.0, 1.0))) - px * 0.4)
    * step(-r * 1.6, q.y) * step(q.y, -r * 1.2);
  c = mix(c, vec3(0.2, 0.13, 0.09), max(basket, ropes * 0.8) * (1.0 - alpha));
  alpha = max(alpha, max(basket, ropes * 0.7));
  return c;
}

vec3 scene(vec2 p) {
  float hz = mix(0.6, 0.66, uScroll);
  float light = max(uDay, uDusk);
  vec2 sun = vec2(0.075, hz + mix(0.05, 0.27, smoothstep(0.05, 0.6, uSunUp)));
  if (light < 0.02) sun = vec2(0.09, hz + 0.25);
  vec3 c = airAbove(p, hz, sun);

  vec3 ro = vec3(0.0, 1.62 + 0.05 * sin(uTime * 0.2), uTravel * 1.1 + uTime * 0.09 * uCalm);
  vec3 rd = normalize(vec3(p.x * 1.15, (p.y - hz) * 1.05, 1.0));
  vec3 sd = normalize(vec3((sun.x) * 1.4, (sun.y - hz) * 0.9 + 0.12, 0.75));

  vec3 lit = mix(vec3(0.34, 0.42, 0.72), mix(vec3(1.0, 0.985, 0.95), uSunColor, 0.35 + 0.5 * uDusk), light);
  vec3 shade = mix(uSkyTop * 0.75, mix(uSkyMid, uSkyTop, 0.35), 0.5 * light + 0.15);
  shade = mix(shade, vec3(0.42, 0.55, 0.78), 0.42 * uDay * (1.0 - uDusk));

  // Peaks as planes at a fixed distance, the clouds in front of and behind them
  float d1 = 9.5 - uScroll * 2.0, d2 = 15.0 - uScroll * 2.0;
  float hitAt = 60.0;
  vec3 rock = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    float dist = k == 0 ? d1 : d2;
    vec3 at = ro + rd * (dist / rd.z);
    float h = peakHeight(at.x, float(k)) * (k == 0 ? 1.0 : 1.35);
    if (at.y < h && dist < hitAt) {
      float below = h - at.y;
      vec2 q = vec2(at.x * 1.5, below * 1.2) + float(k) * 9.0;
      // Arêtes run diagonally down from the summit: one side in the light, one in the shade
      q.x += (n2(vec2(below * 2.2, at.x * 0.7 + float(k) * 5.0)) - 0.5) * 0.9;
      vec2 slope = rockSlope(q * 1.6);
      float crest = n2(vec2(at.x * 1.9 + float(k) * 7.0, below * 0.5)) - n2(vec2(at.x * 1.9 + 0.3 + float(k) * 7.0, below * 0.5));
      float relief = clamp(dot(slope, vec2(-sign(sun.x - p.x), -0.55)) * 0.95 + crest * 1.7 * sign(sun.x - p.x), -1.0, 1.0);
      float white = smoothstep(0.66, 0.4, n2(q * vec2(3.1, 1.6)) * 0.5 + n2(q * vec2(9.0, 4.0)) * 0.3 + below * 0.13 - relief * 0.12);
      vec3 stone = mix(uSkyTop * 0.42, vec3(0.2, 0.2, 0.26), 0.45 * light);
      vec3 snowy = mix(shade * 1.02, lit, clamp(0.5 + relief * 1.2, 0.0, 1.0));
      rock = mix(stone * (0.8 + relief * 0.5) + lit * max(relief, 0.0) * 0.22, snowy, white);
      rock = mix(rock, mix(uSkyLow, uSkyMid, 0.4), (k == 0 ? 0.16 : 0.45));
      hitAt = dist / rd.z;
    }
  }

  // March through the clouds
  vec4 sum = vec4(0.0);
  float bottom = -1.0, top = 0.72;
  if (rd.y < 0.0) {
    float t = (top - ro.y) / min(rd.y, -0.001);
    float end = min(hitAt, 46.0);
    t += dither() * (0.05 + 0.034 * t);
    for (int i = 0; i < 58; i++) {
      if (t > end || sum.a > 0.985) break;
      vec3 q = ro + rd * t;
      float den = cloudDensity(q, t < 6.0 ? 5 : t < 14.0 ? 4 : 3);
      if (den > 0.01) {
        float dif = clamp((den - cloudDensity(q + sd * 0.2, 3)) * 0.75 + (0.5 - 0.5 * cloudDensity(q + sd * 0.5, 2)) * 0.7, 0.0, 1.0);
        float depth = clamp((q.y - bottom) / (top - bottom), 0.0, 1.0);
        vec3 col = mix(shade * (0.5 + 0.62 * depth), lit, clamp(dif * 1.35 * (0.35 + 0.8 * depth), 0.0, 1.0));
        col += uGlow * dif * 0.1;
        col = mix(col, mix(uSkyLow, uSkyMid, 0.18), 1.0 - exp(-0.0017 * t * t));
        float a = den * 0.7;
        sum += vec4(col * a, a) * (1.0 - sum.a);
      }
      t += 0.05 + 0.034 * t;
    }
    if (hitAt > 50.0) {
      vec3 far = mix(uSkyLow, uSkyMid, 0.18);
      float a = (1.0 - sum.a) * smoothstep(0.0, -0.035, rd.y);
      sum += vec4(far * a, a);
    }
    // Valley floor under the gaps
    float rest = (1.0 - sum.a) * smoothstep(-0.12, -0.3, rd.y);
    sum += vec4(shade * 0.55 * rest, rest);
  }
  if (hitAt < 50.0) c = rock;
  c = c * (1.0 - sum.a) + sum.rgb;

  // Balloons: with the wind, slowly rising
  if (light > 0.05 && abs(uWind) < 0.75) {
    for (float k = 0.0; k < 4.0; k += 1.0) {
      float r = 0.017 + 0.021 * hash11(k * 3.1 + 2.0) * (k < 1.0 ? 1.8 : 1.0);
      float drift = fract(hash11(k * 7.7) + uTime * 0.0016 * (1.0 + k * 0.2)) * 2.0 - 1.0;
      vec2 at = vec2(k < 1.0 ? -0.1 + 0.02 * sin(uTime * 0.07) : drift * (halfW + 0.1),
        hz + (k > 2.5 ? 0.2 : 0.09) + 0.12 * hash11(k * 5.3 + 1.0) + 0.008 * sin(uTime * 0.3 + k * 2.0) - uScroll * 0.05);
      if (length(p - at) > r * 2.2) continue;
      float a;
      vec3 one = k < 1.0 ? vec3(0.95, 0.27, 0.2) : k < 2.0 ? vec3(0.16, 0.5, 0.86) : k < 3.0 ? vec3(0.98, 0.72, 0.18) : vec3(0.55, 0.26, 0.7);
      vec3 two = k < 1.0 ? vec3(1.0, 0.86, 0.36) : vec3(0.98, 0.95, 0.88);
      vec3 b = balloon(p - at, r, one, two, uDusk * (0.6 + 0.4 * sin(uTime * 0.9 + k * 3.0)), a);
      c = mix(c, mix(b, uSkyLow, 0.08), a);
    }
  }
  return c;
}
`;
