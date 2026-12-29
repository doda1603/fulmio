import { t } from '@lingui/core/macro';
import { clamp01, hex, mix, smoothstep, worldPalette, type Rgb, type WorldPalette } from './palette';
import { DIM_CAP, DIM_TONE } from './shows/common';
import type { WorldMoment, WorldPlace } from './state';

// Below the lake, the weather page shows a nature show that matches the weather of the selected
// hour. This says which one appears when, what it is called and which tones the cards in front of it
// have. The drawing happens in shows/*.ts and showRenderer.ts.

export type ShowId =
  | 'cloudSea'
  | 'supercell'
  | 'waterfall'
  | 'iceCave'
  | 'lighthouse'
  | 'aurora'
  | 'starTrails'
  | 'halo'
  | 'tulips'
  | 'lavender'
  | 'dunes'
  | 'goldForest'
  | 'mistForest';

export type ShaderId =
  | 'cloudSea'
  | 'supercell'
  | 'waterfall'
  | 'iceCave'
  | 'lighthouse'
  | 'aurora'
  | 'starTrails'
  | 'halo'
  | 'fields'
  | 'dunes'
  | 'forest';

type Tones = readonly [string, string, string];

export interface ShowInfo {
  shader: ShaderId;
  title: string;
  text: string;
  /** Sentence for darkness, if it has to read differently then */
  nightText?: string;
  /** Colors of the cards from top to bottom, by day and by night */
  day: Tones;
  night: Tones;
  /** Ground at the end of the page, blends into the footer */
  floor: { day: string; night: string };
  /** Sky of the scene if it differs from the weather on the ground */
  sky?: Partial<Record<'cloud' | 'rain' | 'snow' | 'fog' | 'storm', number>>;
}

export const SHOWS: Record<ShowId, ShowInfo> = {
  cloudSea: {
    shader: 'cloudSea',
    title: t`Wolkenmeer`,
    text: t`Hier unten ist es grau. Ein paar Kilometer höher scheint die Sonne auf die Wolken.`,
    nightText: t`Hier unten ist es dunkel. Ein paar Kilometer höher liegt die Wolkendecke im Sternenlicht.`,
    day: ['#2c5c8c', '#1c4068', '#0f2743'],
    night: ['#252f68', '#171e4a', '#0b0f2c'],
    floor: { day: '#26435f', night: '#121838' },
    sky: { cloud: 0.08, rain: 0, snow: 0, fog: 0, storm: 0 },
  },
  supercell: {
    shader: 'supercell',
    title: t`Superzelle`,
    text: t`Manche Gewitter drehen sich als Ganzes. Sie sind selten, aber mächtiger als alle anderen.`,
    day: ['#2f4b53', '#1d333b', '#0e1c22'],
    night: ['#26304f', '#171e37', '#0b0f20'],
    floor: { day: '#26251a', night: '#12121a' },
  },
  waterfall: {
    shader: 'waterfall',
    title: t`Wasserfall`,
    text: t`Je mehr es regnet, desto breiter stürzt das Wasser über die Basaltsäulen ins Tal.`,
    day: ['#1f5a4e', '#123d36', '#082320'],
    night: ['#173f48', '#0e2932', '#07171d'],
    floor: { day: '#14231c', night: '#0b1516' },
  },
  iceCave: {
    shader: 'iceCave',
    title: t`Eishöhle`,
    text: t`Draußen schneit es, drinnen leuchtet das Eis. Blau ist die einzige Farbe, die es durchlässt.`,
    day: ['#0e6489', '#0a4564', '#052a40'],
    night: ['#114a78', '#0b3054', '#061b33'],
    floor: { day: '#1a4a66', night: '#0f2c49' },
  },
  lighthouse: {
    shader: 'lighthouse',
    title: t`Schwere See`,
    text: t`Bei Sturm rollt an der Küste eine Welle nach der anderen auf den Leuchtturm zu.`,
    day: ['#28545c', '#193a42', '#0c2127'],
    night: ['#1c3856', '#11243b', '#091523'],
    floor: { day: '#123036', night: '#0a1a28' },
  },
  aurora: {
    shader: 'aurora',
    title: t`Polarlicht`,
    text: t`So klare, kalte Nächte gehören hoch im Norden dem Polarlicht über dem Eis.`,
    day: ['#17505c', '#0f3543', '#071d29'],
    night: ['#14505a', '#0d3442', '#061c29'],
    floor: { day: '#0f3a42', night: '#0b2c36' },
    sky: { cloud: 0 },
  },
  starTrails: {
    shader: 'starTrails',
    title: t`Sternspuren`,
    text: t`Weil sich die Erde dreht, wandern die Sterne im Kreis. Scroll weiter und sieh ihnen zu.`,
    day: ['#38306e', '#241f50', '#13102f'],
    night: ['#332c6a', '#201c4c', '#100e2c'],
    floor: { day: '#12112a', night: '#0c0b20' },
    sky: { cloud: 0 },
  },
  halo: {
    shader: 'halo',
    title: t`Diamantstaub`,
    text: t`In klarer Kälte schweben Eiskristalle in der Luft und malen Ringe um die Sonne.`,
    day: ['#3a6090', '#26456d', '#142a48'],
    night: ['#33407c', '#212a58', '#111735'],
    floor: { day: '#30496f', night: '#28305c' },
    sky: { cloud: 0 },
  },
  tulips: {
    shader: 'fields',
    title: t`Tulpenfelder`,
    text: t`Frühling bis zum Horizont. Der Wind läuft als Welle durch die Reihen.`,
    day: ['#2f6238', '#1f4528', '#102817'],
    night: ['#403a63', '#292645', '#151428'],
    floor: { day: '#21401f', night: '#1a1c2a' },
  },
  lavender: {
    shader: 'fields',
    title: t`Lavendelfelder`,
    text: t`Sommer bis zum Horizont. Der Wind läuft als Welle durch die Blüten.`,
    day: ['#5b4690', '#3f2f6b', '#241a42'],
    night: ['#433a78', '#2c2656', '#171331'],
    floor: { day: '#33264f', night: '#1d1836' },
  },
  dunes: {
    shader: 'dunes',
    title: t`Sandmeer`,
    text: t`Heißer Boden bricht das Licht: Die Luft flimmert, und die Ferne verschwimmt.`,
    day: ['#8a4f26', '#633517', '#3b1e0d'],
    night: ['#4a3350', '#302036', '#1a111f'],
    floor: { day: '#6b3a1a', night: '#2c1c2a' },
  },
  goldForest: {
    shader: 'forest',
    title: t`Lichtwald`,
    text: t`Klare Luft und eine tiefe Sonne: Die Strahlen fallen schräg durch das Laub.`,
    day: ['#6b4f1c', '#4a3613', '#2a1e0a'],
    night: ['#43345a', '#2b213c', '#171122'],
    floor: { day: '#44290d', night: '#22172a' },
  },
  mistForest: {
    shader: 'forest',
    title: t`Nebelwald`,
    text: t`Millionen feiner Tropfen verschlucken alles, was weiter weg ist. Bleib still, dann siehst du ihn.`,
    day: ['#47605f', '#304544', '#1a2827'],
    night: ['#2f3f55', '#1e2a3b', '#101722'],
    floor: { day: '#222d23', night: '#141b22' },
  },
};

export const SHOW_IDS = Object.keys(SHOWS) as ShowId[];

const DAY_MS = 86_400_000;

/** Day of the year, shifted by half a year in the southern hemisphere */
function seasonDay(time: Date, latitude: number): number {
  const day = (time.getTime() - Date.UTC(time.getUTCFullYear(), 0, 1)) / DAY_MS;
  return latitude < 0 ? (day + 182.6) % 365.25 : day;
}

/** Below this sun elevation it counts as night for the selection */
const NIGHT_BELOW = -5;
const WET = 0.12;

export function showFor(m: WorldMoment, place: WorldPlace, time: Date): ShowId {
  if (m.storm > 0.5) return 'supercell';
  if (m.snow > WET && m.snow >= m.rain) return 'iceCave';
  if (m.gale > 0.5) return 'lighthouse';
  if (m.rain > WET) return 'waterfall';
  if (m.fog > 0.5) return 'mistForest';
  if (m.cloud >= 0.62) return 'cloudSea';

  const frosty = m.temperature <= 2 || m.snowCover > 0.5;
  if (m.sunElevation < NIGHT_BELOW) {
    const north = Math.abs(place.latitude) >= 58 && m.temperature < 10;
    return frosty || north ? 'aurora' : 'starTrails';
  }
  if (m.temperature >= 28) return 'dunes';
  if (frosty) return 'halo';
  if (m.temperature < 11) return 'goldForest';
  if (Math.abs(place.latitude) < 24) return 'lavender';
  const day = seasonDay(time, place.latitude);
  if (day >= 60 && day < 152) return 'tulips';
  return day >= 152 && day < 258 ? 'lavender' : 'goldForest';
}

/** Daylight and twilight as the scenes need them */
export function showLight(sunElevation: number): { day: number; dusk: number; sunUp: number } {
  return {
    day: smoothstep(-2, 12, sunElevation),
    dusk: smoothstep(-10, -1, sunElevation) * (1 - smoothstep(4, 15, sunElevation)),
    sunUp: Math.max(0, sunElevation / 50),
  };
}

export interface ShowTones {
  deep: readonly [Rgb, Rgb, Rgb];
  floor: Rgb;
}

export function showTones(id: ShowId, sunElevation: number): ShowTones {
  const show = SHOWS[id];
  const light = showLight(sunElevation);
  const t = Math.max(light.day, light.dusk * 0.6);
  const tone = (i: number) => mix(hex(show.night[i]), hex(show.day[i]), t);
  return {
    deep: [tone(0), tone(1), tone(2)],
    floor: mix(hex(show.floor.night), hex(show.floor.day), t),
  };
}

export function mixShowTones(a: ShowTones, b: ShowTones, t: number): ShowTones {
  return {
    deep: [mix(a.deep[0], b.deep[0], t), mix(a.deep[1], b.deep[1], t), mix(a.deep[2], b.deep[2], t)],
    floor: mix(a.floor, b.floor, t),
  };
}

/** Sky colors of the scene: above the sea of clouds it is clear, even if it is raining below */
export function showPalette(id: ShowId, m: WorldMoment): WorldPalette {
  return worldPalette({
    sunElevation: m.sunElevation,
    cloud: m.cloud,
    rain: m.rain,
    snow: m.snow,
    fog: m.fog,
    storm: m.storm,
    temperature: m.temperature,
    ...SHOWS[id].sky,
  });
}

export function showText(id: ShowId, sunElevation: number): string {
  const show = SHOWS[id];
  return sunElevation < NIGHT_BELOW && show.nightText ? show.nightText : show.text;
}

/** This is how dark the shader draws a color behind cards and text (see `SHOW_MAIN`) */
export function dimmed(color: Rgb, tone: Rgb): Rgb {
  const lum = 0.2126 * color[0] ** 2 + 0.7152 * color[1] ** 2 + 0.0722 * color[2] ** 2;
  const k = Math.sqrt((DIM_CAP * (1 - Math.exp(-lum / DIM_CAP))) / Math.max(lum, 0.0001));
  return mix([clamp01(color[0] * k), clamp01(color[1] * k), clamp01(color[2] * k)], tone, DIM_TONE);
}
