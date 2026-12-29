/** Starry night: while scrolling, the stars turn around the pole and draw ever longer trails. */
export const STAR_TRAILS = `
vec3 scene(vec2 p) {
  p.y -= lift(0.12);
  vec2 pole = vec2(0.02, 0.66);
  vec2 d = p - pole;
  float r = length(d);
  float ang = atan(d.y, d.x);
  float turn = uTravel * 0.09 + uTime * 0.0035;
  float trail = 0.004 + 1.25 * smoothstep(0.12, 0.92, uScroll) * smoothstep(0.12, 0.92, uScroll);

  vec3 c = mix(vec3(0.16, 0.13, 0.33), vec3(0.03, 0.035, 0.13), smoothstep(0.08, 0.72, p.y));
  c = mix(c, uSkyTop, 0.3);
  c += vec3(0.95, 0.42, 0.3) * exp(-max(p.y - 0.14, 0.0) * 9.0) * 0.3;

  // Milky Way, turns along
  float cs = cos(turn), sn = sin(turn);
  vec2 q = mat2(cs, -sn, sn, cs) * d;
  float along = q.x * 0.5 + q.y * 0.86;
  float across = q.x * 0.86 - q.y * 0.5 + 0.075 + 0.05 * sin(along * 3.0);
  float glow = exp(-across * across * 52.0);
  float dust = fbm(vec2(along * 5.5, across * 13.0) + 4.0, 5);
  float lane = smoothstep(0.42, 0.62, fbm(vec2(along * 3.4 + 9.0, across * 21.0), 5)) * exp(-pow((across + 0.012) * 15.0, 2.0));
  float river = glow * (0.38 + 1.25 * smoothstep(0.3, 0.78, dust));
  vec3 milk = mix(vec3(0.42, 0.4, 0.86), vec3(1.0, 0.72, 0.62), smoothstep(0.35, 0.75, dust) * exp(-along * along * 5.0));
  float fade = 1.0 - 0.62 * smoothstep(0.35, 0.95, uScroll);
  c += milk * river * 0.62 * fade * (1.0 - lane * 0.86);
  c += vec3(0.95, 0.35, 0.55) * smoothstep(0.7, 0.86, n2(vec2(along * 11.0, across * 15.0) + 30.0)) * glow * 0.26 * fade;
  float fine = stars(q + 5.0, 62.0, uTime) + stars(q + 9.0, 95.0, uTime) * 0.7;
  c += vec3(0.9, 0.92, 1.0) * fine * (0.18 + 0.75 * glow) * fade;

  // Stars on rings around the pole: first dots, then arcs
  for (float layer = 0.0; layer < 3.0; layer += 1.0) {
    float rings = 118.0 + layer * 61.0;
    float ring = floor(r * rings);
    float off = abs(fract(r * rings) - 0.5) / rings / px;
    float shape = exp(-off * off * (0.62 + layer * 0.35));
    for (float k = 0.0; k < 3.0; k += 1.0) {
      float seed = ring * 3.17 + layer * 71.0 + k * 23.0;
      float at = hash11(seed) * 6.28318 - turn;
      float a = mod(at - ang + 12.56637, 6.28318);
      float bright = pow(hash11(seed + 1.7), 3.0);
      float len = trail * (0.65 + 0.7 * hash11(seed + 4.0));
      float head = r * a / px;
      float body = smoothstep(len, len * 0.35, a) * step(0.0008, a);
      float dot1 = exp(-head * head * 0.35) + exp(-pow(r * (6.28318 - a) / px, 2.0) * 0.35);
      vec3 tint = mix(vec3(0.58, 0.74, 1.0), vec3(1.0, 0.78, 0.55), hash11(seed + 9.0));
      float long1 = smoothstep(0.02, 0.4, trail);
      c += tint * shape * (body * long1 * (0.12 + 0.68 * bright) + dot1 * (0.1 + 1.6 * bright)) * smoothstep(0.15, 0.3, p.y);
    }
  }

  // Shooting stars
  float slot = floor(uTime / 4.5);
  float when = fract(uTime / 4.5) * 4.5;
  if (when < 0.9) {
    vec2 from = vec2((hash11(slot * 3.1) - 0.5) * halfW * 1.7, 0.6 + 0.36 * hash11(slot * 1.7));
    vec2 dir = normalize(vec2(hash11(slot * 5.3) - 0.5, -0.45));
    vec2 rel = p - from - dir * when * 0.5;
    float back = dot(rel, -dir);
    float side = abs(dot(rel, vec2(-dir.y, dir.x)));
    c += vec3(0.95, 0.97, 1.0) * smoothstep(0.2, 0.0, back) * step(0.0, back) * exp(-side / (px * 1.5)) * sin(when / 0.9 * 3.1416);
  }

  // Moon, when it is there
  vec2 at = vec2(-0.13, 0.86);
  c += vec3(0.5, 0.6, 1.0) * exp(-length(p - at) * 13.0) * 0.18;
  vec4 m = moonDisc(p, at, 0.024);
  c = mix(c, m.rgb, m.a);

  // Hills, an old tree and a campfire with sparks
  float far = 0.17 + 0.06 * fbm(vec2(p.x * 4.0 + 7.0, 1.0), 4);
  c = mix(c, vec3(0.055, 0.05, 0.14), smoothstep(px, -px, p.y - far));
  float hill = 0.115 + 0.055 * cos(p.x * 5.0 - 0.6) + 0.008 * fbm(vec2(p.x * 30.0, 4.0), 3);
  float grass = hill + 0.012 * n2(vec2(p.x * 240.0, 3.0)) * n2(vec2(p.x * 31.0, 8.0));
  vec2 fire = vec2(-0.085, 0.158);
  float flicker = 0.85 + 0.15 * sin(uTime * 9.0) * sin(uTime * 5.3);
  vec3 land = mix(vec3(0.012, 0.012, 0.04), vec3(0.03, 0.028, 0.075), smoothstep(0.0, 0.14, p.y));
  land += vec3(1.0, 0.42, 0.1) * exp(-length((p - fire) * vec2(1.0, 2.2)) * 15.0) * 0.42 * flicker;
  c = mix(c, land, smoothstep(px, -px, p.y - grass));

  vec2 t = p - vec2(0.095, 0.155);
  float bend = 0.012 * sin(t.y * 17.0) + t.y * 0.07;
  float trunk = smoothstep(px, -px, abs(t.x - bend) - mix(0.0095, 0.003, clamp(t.y / 0.15, 0.0, 1.0)) - 0.008 * exp(-max(t.y, 0.0) * 75.0)) * step(-0.02, t.y) * step(t.y, 0.16);
  float crown = 0.0;
  for (float k = 0.0; k < 9.0; k += 1.0) {
    float a = 0.35 + k * 0.32;
    vec2 e = vec2(cos(a), sin(a) * 0.62) * (0.05 + 0.032 * hash11(k * 3.0));
    vec2 b = t - vec2(0.014, 0.142) - e;
    float lump = (fbm(p * 58.0 + k * 3.0, 3) - 0.5) * 0.042;
    crown = max(crown, smoothstep(0.034 + px, 0.034 - px, length(b * vec2(1.0, 1.25)) + lump));
    // Branches
    vec2 s = t - vec2(bend, 0.095);
    float g = clamp(dot(s, normalize(e)), 0.0, length(e) + 0.03);
    trunk = max(trunk, smoothstep(px, -px, length(s - normalize(e) * g) - mix(0.0036, 0.0008, g / 0.09)));
  }
  vec3 bark = vec3(0.016, 0.014, 0.045) + vec3(0.8, 0.32, 0.07) * smoothstep(0.02, -0.02, t.x) * exp(-max(t.y, 0.0) * 13.0) * 0.18 * flicker;
  c = mix(c, bark, max(trunk, crown * 0.97));

  vec2 f = p - fire;
  float lick = n2(vec2(f.x * 95.0, f.y * 55.0 - uTime * 4.2));
  float wide = 0.0085 * smoothstep(-0.004, 0.006, f.y) * pow(max(0.0, 1.0 - f.y / (0.03 + 0.012 * lick)), 0.8);
  float flame = smoothstep(px * 1.5, -px, abs(f.x + (lick - 0.5) * f.y * 0.35) - wide) * step(-0.004, f.y);
  float logs = min(seg(f, vec2(-0.011, -0.004), vec2(0.008, 0.001), 0.0016, 0.0016), seg(f, vec2(0.011, -0.004), vec2(-0.008, 0.001), 0.0016, 0.0016));
  c += vec3(1.0, 0.45, 0.12) * exp(-length(f - vec2(0.0, 0.01)) * 38.0) * 0.5 * flicker;
  c = mix(c, mix(vec3(1.0, 0.36, 0.06), vec3(1.0, 0.92, 0.55), smoothstep(0.024, 0.0, f.y + abs(f.x) * 2.0)), flame);
  c = mix(c, vec3(0.09, 0.035, 0.03), smoothstep(px, -px, logs));
  for (float k = 0.0; k < 12.0; k += 1.0) {
    float life = fract(uTime * (0.16 + 0.1 * hash11(k)) + hash11(k * 3.0));
    vec2 s = fire + vec2(0.02 * sin(uTime * 1.3 + k * 2.0) * life + (hash11(k * 5.0) - 0.5) * 0.02 + uWind * 0.05 * life, 0.012 + life * 0.17);
    c += vec3(1.0, 0.6, 0.2) * exp(-pow(length(p - s) / px, 2.0) * 0.25) * (1.0 - life) * 0.95;
  }
  return c;
}
`;
