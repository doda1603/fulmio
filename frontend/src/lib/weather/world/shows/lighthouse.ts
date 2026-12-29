/** Storm: heavy sea as a real height field, a lighthouse on the cliff, spray leaping high. */
export const LIGHTHOUSE = `
float swell(vec2 q, int octaves) {
  float h = 0.0, a = 0.62, f = 0.34;
  float t = uTime * 0.85 * uCalm + 20.0;
  mat2 turn = mat2(0.83, 0.56, -0.56, 0.83);
  float choppy = 2.6;
  for (int i = 0; i < octaves; i++) {
    vec2 w = q * f + vec2(t * 0.34, t * 0.12) * (1.0 + float(i) * 0.22);
    w += n2(w * 1.1 + float(i) * 7.0) * 1.7;
    vec2 s = 1.0 - abs(sin(w));
    vec2 c = abs(cos(w));
    s = mix(s, c, s);
    h += pow(1.0 - pow(s.x * s.y, 0.65), choppy) * a;
    q = turn * q;
    f *= 1.92;
    a *= 0.34;
    choppy = mix(choppy, 1.0, 0.22);
  }
  return h;
}

vec3 scene(vec2 p) {
  float hz = mix(0.52, 0.6, uScroll);
  float light = max(uDay, uDusk * 0.7);
  float y = p.y - hz;
  vec3 dark = mix(vec3(0.035, 0.055, 0.1), vec3(0.2, 0.27, 0.32), light);
  vec3 pale = mix(vec3(0.12, 0.18, 0.28), mix(vec3(0.66, 0.74, 0.74), vec3(0.95, 0.62, 0.44), uDusk * 0.7), light);
  float wind = uWind >= 0.0 ? 1.0 : -1.0;

  // Racing clouds, the sky breaks open below
  float persp = 1.0 / (max(y, 0.0) + 0.16);
  vec2 q = vec2(p.x * persp + wind * -uTime * 0.09, persp * 1.5);
  vec2 warp = vec2(fbm(q * 1.2, 3), fbm(q * 1.2 + 9.0, 3)) - 0.5;
  float deck = fbm(q * vec2(0.9, 1.8) + warp * 1.7, 5);
  vec3 c = mix(dark * 0.75, mix(dark, pale, 0.78), smoothstep(0.34, 0.68, deck));
  c = mix(c, pale, exp(-max(y, 0.0) * 9.0) * 0.78);
  c += vec3(0.8, 0.82, 1.0) * uFlash * 0.18;

  // Cliff with tower; the beam turns toward us and away again
  vec2 rockAt = vec2(0.055, hz - 0.012);
  vec2 r = p - rockAt;
  float turn = uTime * 0.62 * uCalm + 0.8;
  vec2 lamp = rockAt + vec2(0.012, 0.226);
  vec2 l = p - lamp;
  float toward = cos(turn);
  for (float k = 0.0; k < 2.0; k += 1.0) {
    float s = sin(turn) * (k < 1.0 ? 1.0 : -1.0);
    float facing = toward * (k < 1.0 ? 1.0 : -1.0);
    float along = l.x * sign(s);
    float reach = abs(s) * 0.95 + 0.05;
    float open = 0.02 + 0.13 * max(along, 0.0) * (1.0 + 0.8 * max(facing, 0.0));
    float cone = smoothstep(open, 0.0, abs(l.y - along * 0.03)) * step(0.0, along) * smoothstep(reach, 0.0, along);
    float haze = 0.55 + 0.6 * fbm(p * vec2(7.0, 11.0) + vec2(-uTime * 0.5 * wind, 0.0), 3);
    c += vec3(1.0, 0.92, 0.66) * cone * haze * (0.3 + 0.35 * (1.0 - light)) * (0.6 + 0.4 * abs(s));
  }
  float coast = smoothstep(0.3, 0.1, abs(r.x - 0.05));
  float cliffTop = 0.062 * smoothstep(0.15, 0.03, abs(r.x + 0.006)) + 0.016 * (n2(vec2(r.x * 60.0, 3.0)) - 0.5) * coast + 0.024 * coast - 0.006;
  vec2 f = rockSlope(r * vec2(52.0, 40.0));
  vec3 stone = mix(vec3(0.03, 0.04, 0.05), vec3(0.29, 0.31, 0.31), clamp(0.4 + dot(f, vec2(-0.85, 0.75)), 0.0, 1.0)) * (0.28 + 0.8 * light);
  stone = mix(stone, vec3(0.2, 0.28, 0.13) * (0.3 + 0.7 * light), smoothstep(0.022, 0.0, cliffTop - r.y + 0.012 * n2(r * 190.0) - 0.004) * 0.8);
  float mask = smoothstep(px, -px, r.y - cliffTop) * step(-0.07, r.y);
  vec2 t = r - vec2(0.012, 0.052);
  float half1 = mix(0.0145, 0.0098, clamp(t.y / 0.155, 0.0, 1.0));
  float tower = smoothstep(px, -px, abs(t.x) - half1) * step(0.0, t.y) * step(t.y, 0.155);
  vec3 paint = mix(vec3(0.78, 0.16, 0.13), vec3(0.95, 0.94, 0.9), step(0.5, fract(t.y * 13.0 + 0.1)));
  paint *= (0.34 + 0.66 * light) * (0.62 + 0.5 * smoothstep(half1, -half1, t.x));
  float gallery = smoothstep(px, -px, max(abs(t.x) - 0.0135, abs(t.y - 0.158) - 0.0026));
  float room = smoothstep(px, -px, max(abs(t.x) - 0.0072, abs(t.y - 0.171) - 0.0105));
  float cap = smoothstep(px, -px, max(t.y - 0.196 + abs(t.x) * 1.25, 0.181 - t.y));
  c = mix(c, stone, mask);
  c = mix(c, paint, tower);
  c = mix(c, vec3(0.08, 0.09, 0.11), max(gallery, cap));
  c = mix(c, vec3(1.0, 0.94, 0.7), room);
  float flare = pow(max(0.0, toward), 14.0) + pow(max(0.0, -toward), 14.0);
  c += vec3(1.0, 0.93, 0.7) * (exp(-length(l) * 26.0) * (0.55 + 1.5 * flare) + exp(-length(l) * 7.0) * flare * 0.55);
  float house = smoothstep(px, -px, max(abs(t.x + 0.034) - 0.015, max(-t.y - 0.008, t.y - min(0.016, 0.03 - abs(t.x + 0.034) * 0.95))));
  c = mix(c, vec3(0.6, 0.62, 0.62) * (0.2 + 0.6 * light), house);
  c = mix(c, vec3(1.0, 0.78, 0.4), smoothstep(px, -px, max(abs(t.x + 0.031) - 0.0028, abs(t.y - 0.006) - 0.0034)));

  // The sea: view just above the crests
  vec3 ro = vec3(0.0, 2.15 + 0.16 * sin(uTime * 0.55 * uCalm), uTravel * 2.4);
  vec3 rd = normalize(vec3(p.x * 1.1, y - 0.012, 0.62));
  if (rd.y < 0.012) {
    float ta = 0.0, tb = 60.0;
    float ha = ro.y;
    vec3 far = ro + rd * tb;
    float hb = far.y - swell(far.xz, 3);
    if (hb < 0.0) {
      float tm = 0.0;
      for (int i = 0; i < 9; i++) {
        tm = mix(ta, tb, clamp(ha / (ha - hb), 0.02, 0.98));
        vec3 at = ro + rd * tm;
        float hm = at.y - swell(at.xz, 3);
        if (hm < 0.0) { tb = tm; hb = hm; } else { ta = tm; ha = hm; }
      }
      vec3 at = ro + rd * tm;
      float e = max(0.012, tm * tm * 0.0011);
      float h = swell(at.xz, 5);
      vec3 n = normalize(vec3(h - swell(at.xz + vec2(e, 0.0), 5), e, h - swell(at.xz + vec2(0.0, e), 5)));
      float fresnel = pow(1.0 - max(dot(n, -rd), 0.0), 3.0) * 0.62;
      vec3 mirror = mix(dark, pale, clamp(reflect(rd, n).y * -1.2 + 0.85, 0.0, 1.0));
      vec3 body = mix(vec3(0.012, 0.06, 0.085), vec3(0.05, 0.22, 0.24), light);
      float crest = smoothstep(0.38, 1.15, h);
      body += vec3(0.08, 0.36, 0.33) * crest * (0.18 + 0.75 * light) * (0.5 + 0.6 * max(0.0, n.z));
      vec3 sea = mix(body, mirror * 0.92, fresnel);
      sea *= 0.72 + 0.55 * clamp(dot(n, normalize(vec3(-0.5, 0.7, 0.45))), 0.0, 1.0);
      // Foam on the crests, drawn into streaks by the wind
      float lace = fbm(at.xz * vec2(1.7, 3.4) + vec2(-uTime * 0.35 * wind, 0.0), 4);
      float foam = smoothstep(0.62, 1.05, h + (lace - 0.5) * 1.1);
      foam += smoothstep(0.62, 0.8, lace) * smoothstep(0.1, 0.7, h) * 0.32;
      vec3 white = mix(vec3(0.3, 0.38, 0.48), vec3(0.93, 0.97, 0.97), light);
      sea = mix(sea, white, clamp(foam, 0.0, 1.0) * 0.85);
      float beamSea = exp(-abs(at.x - 1.5 * sin(turn) * at.z * 0.12) * 0.9) * max(0.0, toward);
      sea += vec3(1.0, 0.9, 0.62) * beamSea * 0.16 * (1.2 - light) * (0.4 + n.y);
      sea = mix(sea, mix(pale, dark, 0.35), 1.0 - exp(-tm * tm * 0.00115));
      float cover = smoothstep(0.0, 0.004, -(rd.y - 0.012));
      // In front of the cliff, the cliff stays
      cover *= 1.0 - mask * smoothstep(-0.035, -0.012, r.y);
      c = mix(c, sea, cover);
    }
  }

  // Breaker at the cliff
  float beat = fract(uTime * 0.17);
  float rise = sin(min(beat * 1.7, 1.0) * 3.1416) * 0.18;
  vec2 b = p - vec2(rockAt.x - 0.035, hz - 0.028);
  float burst = fbm(vec2(b.x * 24.0, b.y * 17.0 - uTime * 1.7), 4);
  float plume = smoothstep(rise, rise * 0.15, b.y + abs(b.x) * 1.5 - (burst - 0.4) * 0.14) * step(0.001, rise);
  c = mix(c, mix(vec3(0.42, 0.5, 0.58), vec3(0.96, 0.98, 0.98), light), plume * smoothstep(0.28, 0.62, burst) * smoothstep(-0.05, 0.01, b.y));

  // Flying spray
  float mist = fbm(vec2(p.x * 3.0 - uTime * 0.7 * wind, p.y * 9.0 + uTime * 0.1), 4);
  c = mix(c, pale, smoothstep(0.52, 0.85, mist) * 0.32 * smoothstep(0.24, -0.1, abs(y) - 0.05));
  c += (pale * 0.7 + 0.05) * rainLines(p, 0.25 + uAmount * 0.6) * (0.1 + 0.24 * uAmount);
  return c;
}
`;
