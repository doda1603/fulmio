// Colors of the weather landscape. Sun elevation and weather produce a palette that the
// shader, the water color of the page below it and the navigation share.

/** Color as 0–1 per channel (sRGB) */
export type Rgb = readonly [number, number, number];

export interface WorldPalette {
  skyTop: Rgb;
  skyMid: Rgb;
  skyHorizon: Rgb;
  /** Light of the sun on clouds, snow and slopes */
  sun: Rgb;
  /** Glow around the sun */
  glow: Rgb;
  cloudLit: Rgb;
  cloudShade: Rgb;
  /** Farthest mountains, almost in the color of the horizon */
  mountainFar: Rgb;
  mountainNear: Rgb;
  /** Shore, trees, cabin */
  shore: Rgb;
  snow: Rgb;
  /** Water at the horizon and at your feet */
  water: Rgb;
  /** The lake at your feet, from light to dark; also navigation and sheets at the top of the page */
  deep: readonly [Rgb, Rgb, Rgb];
  /** The big number: top and bottom */
  digitTop: Rgb;
  digitBottom: Rgb;
}

export interface PaletteInput {
  /** Sun elevation in degrees */
  sunElevation: number;
  /** 0–1 */
  cloud: number;
  rain: number;
  snow: number;
  fog: number;
  storm: number;
  temperature: number;
}

export function hex(value: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255) as unknown as Rgb;
}

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function smoothstep(from: number, to: number, v: number): number {
  const t = clamp01((v - from) / (to - from));
  return t * t * (3 - 2 * t);
}

export function toCss(color: Rgb): string {
  return `rgb(${color.map((c) => Math.round(clamp01(c) * 255)).join(' ')})`;
}

/** For CSS variables: "12 40 80", the user of the variable sets the opacity */
export function toTriplet(color: Rgb): string {
  return color.map((c) => Math.round(clamp01(c) * 255)).join(' ');
}

type Tones = Omit<WorldPalette, 'digitTop' | 'digitBottom'>;
type ToneHex = Record<Exclude<keyof Tones, 'deep'>, string> & { deep: readonly [string, string, string] };

const tones = (t: ToneHex): Tones => ({
  ...(Object.fromEntries(
    Object.entries(t)
      .filter(([key]) => key !== 'deep')
      .map(([key, value]) => [key, hex(value as string)]),
  ) as Omit<Tones, 'deep'>),
  deep: t.deep.map(hex) as unknown as Tones['deep'],
});

interface Keyframe {
  elevation: number;
  tones: Tones;
}

/** Clear sky from deep night to high noon */
const CLEAR: readonly Keyframe[] = [
  {
    elevation: -14,
    tones: tones({
      skyTop: '#040a24', skyMid: '#0e1d52', skyHorizon: '#2f4a8c',
      sun: '#c3d2ff', glow: '#5f7ae0',
      cloudLit: '#6a7fc0', cloudShade: '#18244f',
      mountainFar: '#22376f', mountainNear: '#0b1535', shore: '#050a1d', snow: '#8ea6e0',
      water: '#16296a', deep: ['#0e2158', '#0a173f', '#060d27'],
    }),
  },
  {
    elevation: -7,
    tones: tones({
      skyTop: '#0c1650', skyMid: '#3b3a8f', skyHorizon: '#e07a86',
      sun: '#ff9e7a', glow: '#ff7d6b',
      cloudLit: '#d47aa0', cloudShade: '#34307a',
      mountainFar: '#6a4f98', mountainNear: '#1b1a4a', shore: '#0b0c2a', snow: '#a99be0',
      water: '#3a3585', deep: ['#25266c', '#171a4e', '#0b0e30'],
    }),
  },
  {
    elevation: -1,
    tones: tones({
      skyTop: '#1b2a7c', skyMid: '#8a4d9e', skyHorizon: '#ff9558',
      sun: '#ffb067', glow: '#ff6f4a',
      cloudLit: '#ff9a7c', cloudShade: '#5b3d8c',
      mountainFar: '#a3568f', mountainNear: '#2f1f58', shore: '#160f33', snow: '#f0a8b4',
      water: '#6b3f8e', deep: ['#3c2a72', '#221c52', '#0f1033'],
    }),
  },
  {
    elevation: 5,
    tones: tones({
      skyTop: '#23509f', skyMid: '#7c6fb4', skyHorizon: '#ffb765',
      sun: '#ffd28a', glow: '#ff9a4d',
      cloudLit: '#ffd0a0', cloudShade: '#7a6aa6',
      mountainFar: '#a07aa0', mountainNear: '#37365f', shore: '#191a36', snow: '#ffd9c4',
      water: '#5b5a9c', deep: ['#2d3f7c', '#1b2856', '#0d1636'],
    }),
  },
  {
    elevation: 14,
    tones: tones({
      skyTop: '#1b5cb8', skyMid: '#4a90d9', skyHorizon: '#f6ddb4',
      sun: '#ffefc4', glow: '#ffd58a',
      cloudLit: '#fff4e2', cloudShade: '#8fa6c6',
      mountainFar: '#86a9cc', mountainNear: '#28527a', shore: '#12304a', snow: '#fdf6ec',
      water: '#3a7cbc', deep: ['#12557f', '#0a375c', '#051f3a'],
    }),
  },
  {
    elevation: 40,
    tones: tones({
      skyTop: '#0b56bd', skyMid: '#2c86de', skyHorizon: '#bfe6fa',
      sun: '#fff6dc', glow: '#fff0bd',
      cloudLit: '#ffffff', cloudShade: '#9cbcdc',
      mountainFar: '#7fb2d8', mountainNear: '#1f5f7c', shore: '#0f3b46', snow: '#ffffff',
      water: '#1f86c4', deep: ['#0b6590', '#07446b', '#042744'],
    }),
  },
];

/** Solid cloud cover */
const OVERCAST: readonly Keyframe[] = [
  {
    elevation: -14,
    tones: tones({
      skyTop: '#090f22', skyMid: '#18223f', skyHorizon: '#33415f',
      sun: '#9aa9cc', glow: '#4a5a86',
      cloudLit: '#4d5d85', cloudShade: '#131b33',
      mountainFar: '#28344f', mountainNear: '#0e1629', shore: '#060a16', snow: '#7487ad',
      water: '#1a2542', deep: ['#142040', '#0d162e', '#070c1c'],
    }),
  },
  {
    elevation: -4,
    tones: tones({
      skyTop: '#1c2748', skyMid: '#465077', skyHorizon: '#9b8ba4',
      sun: '#d9b3b0', glow: '#a9829a',
      cloudLit: '#9a8faf', cloudShade: '#30395d',
      mountainFar: '#5d5f82', mountainNear: '#1d2542', shore: '#0c1124', snow: '#a3aacb',
      water: '#38426a', deep: ['#232e56', '#161f3d', '#0b1126'],
    }),
  },
  {
    elevation: 8,
    tones: tones({
      skyTop: '#33507a', skyMid: '#6a86ab', skyHorizon: '#f3d9bd',
      sun: '#ffe9c9', glow: '#f4cfa6',
      cloudLit: '#c9d6e6', cloudShade: '#41597c',
      mountainFar: '#8a9fbd', mountainNear: '#27446a', shore: '#10233c', snow: '#e6eefa',
      water: '#46689a', deep: ['#1e4a72', '#123153', '#081b33'],
    }),
  },
  {
    elevation: 40,
    tones: tones({
      skyTop: '#40648c', skyMid: '#7099bd', skyHorizon: '#f1ead9',
      sun: '#fffaf0', glow: '#f7ead0',
      cloudLit: '#dfeaf4', cloudShade: '#52739a',
      mountainFar: '#8bb0cb', mountainNear: '#275674', shore: '#113244', snow: '#f1f7fd',
      water: '#4a86ae', deep: ['#17597f', '#0d3b5a', '#062138'],
    }),
  },
];

/** Dark rain and thunderstorm sky, mixed over it in proportion to the intensity */
const RAIN_DAY = tones({
  skyTop: '#1c2f4c', skyMid: '#476583', skyHorizon: '#b3c4cb',
  sun: '#dbe6ea', glow: '#9db4bd',
  cloudLit: '#91a9bf', cloudShade: '#263c5a',
  mountainFar: '#64829a', mountainNear: '#17334c', shore: '#081a29', snow: '#dce6f0',
  water: '#2f5472', deep: ['#144360', '#0c2b43', '#061728'],
});
const STORM_DAY = tones({
  skyTop: '#1a1c38', skyMid: '#3d3f63', skyHorizon: '#8f8aa0',
  sun: '#d9d2f2', glow: '#7f76b0',
  cloudLit: '#77759c', cloudShade: '#22233f',
  mountainFar: '#4f5273', mountainNear: '#171a33', shore: '#090b1a', snow: '#c4c8dd',
  water: '#2d3053', deep: ['#262a55', '#181a3a', '#0b0c1f'],
});

function mixTones(a: Tones, b: Tones, t: number): Tones {
  const out = {} as Record<string, unknown>;
  for (const key of Object.keys(a) as (keyof Tones)[]) {
    out[key] =
      key === 'deep'
        ? a.deep.map((c, i) => mix(c, b.deep[i], t))
        : mix(a[key] as Rgb, b[key] as Rgb, t);
  }
  return out as unknown as Tones;
}

function atElevation(frames: readonly Keyframe[], elevation: number): Tones {
  if (elevation <= frames[0].elevation) return frames[0].tones;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    if (elevation <= b.elevation) {
      return mixTones(a.tones, b.tones, (elevation - a.elevation) / (b.elevation - a.elevation));
    }
  }
  return frames[frames.length - 1].tones;
}

/** Tint of the number: ice blue in frost, white in the middle range, warm in heat */
function digitTint(temperature: number): Rgb {
  const stops: readonly [number, Rgb][] = [
    [-10, hex('#bfe0ff')],
    [0, hex('#dcf0ff')],
    [12, hex('#ffffff')],
    [22, hex('#fff6da')],
    [30, hex('#ffdf9e')],
    [38, hex('#ffb98a')],
  ];
  if (temperature <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [to, color] = stops[i];
    const [from, before] = stops[i - 1];
    if (temperature <= to) return mix(before, color, (temperature - from) / (to - from));
  }
  return stops[stops.length - 1][1];
}

export function worldPalette(input: PaletteInput): WorldPalette {
  const { sunElevation } = input;
  const daylight = smoothstep(-9, 6, sunElevation);
  // The sunset glow also shines under broken clouds, only a dense cover turns it gray
  const overcast = smoothstep(0.5, 0.97, input.cloud);
  let t = mixTones(atElevation(CLEAR, sunElevation), atElevation(OVERCAST, sunElevation), overcast);

  const wet = clamp01(input.rain * 0.9) * daylight;
  t = mixTones(t, RAIN_DAY, wet * 0.8);
  t = mixTones(t, STORM_DAY, input.storm * (0.35 + 0.55 * daylight));

  // Fog and heavy snowfall pull everything together toward the horizon
  const veil = Math.max(input.fog * 0.75, input.snow * 0.22);
  if (veil > 0) {
    const pale = mix(t.skyHorizon, t.skyMid, 0.55);
    t = {
      ...t,
      skyTop: mix(t.skyTop, pale, veil * 0.5),
      skyMid: mix(t.skyMid, pale, veil * 0.6),
      mountainFar: mix(t.mountainFar, t.skyHorizon, veil * 0.6),
      mountainNear: mix(t.mountainNear, pale, veil * 0.45),
      shore: mix(t.shore, pale, veil * 0.18),
    };
  }

  const tint = digitTint(input.temperature);
  const digitTop = mix(tint, [1, 1, 1], 0.35);
  return {
    ...t,
    digitTop,
    digitBottom: mix(tint, t.skyHorizon, 0.18),
  };
}

/** Relative luminance according to WCAG */
export function luminance(color: Rgb): number {
  const [r, g, b] = color.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
