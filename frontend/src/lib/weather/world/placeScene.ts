import { readable } from './daySky';
import { mix, smoothstep, toCss, worldPalette, type Rgb } from './palette';
import { celestialAt, precipIntensity, type WorldPlace } from './state';
import { RIDGE_COLUMNS, RIDGE_LAYERS, seededRandom, type Terrain } from './terrain';

// "Meine Orte": for each place a small, calm picture of the same landscape as in the header of the
// weather page, with the light and the weather there. Text sits at the top in the sky and at the bottom on
// the ground, both are dark enough for it.

export interface PlaceWeather {
  temperature: number | null;
  /** Percent */
  cloudCover: number;
  /** mm per hour */
  precipitation: number;
  /** cm per hour */
  snowfall: number;
  weatherCode: number | null;
}

export interface PlaceScene {
  /** Sky from top to bottom; only the lowest strip may be light */
  sky: readonly [Rgb, Rgb, Rgb];
  /** Mountain ranges from far to near */
  ridges: readonly Rgb[];
  ground: Rgb;
  cloudColor: Rgb;
  orbColor: Rgb;
  glow: Rgb;
  /** Sun or moon: x 0–1 from the left, y 0 = horizon, 1 = top */
  orb: { x: number; y: number; isSun: boolean; light: number };
  stars: number;
  cloud: number;
  rain: number;
  snow: number;
}

const FOG_CODES = [45, 48];

export function placeScene(weather: PlaceWeather, place: WorldPlace, now: Date): PlaceScene {
  const sky = celestialAt(now, place);
  const snowing = weather.snowfall > 0;
  const amount = precipIntensity(weather.precipitation);
  const storm = (weather.weatherCode ?? 0) >= 95 ? 1 : 0;
  const cloud = Math.max(weather.cloudCover / 100, amount > 0 ? 0.72 : 0, storm * 0.95);
  const rain = snowing ? 0 : amount;
  const snow = snowing ? Math.max(0.3, amount) : 0;
  const palette = worldPalette({
    sunElevation: sky.sunElevation,
    cloud,
    rain,
    snow,
    fog: weather.weatherCode !== null && FOG_CODES.includes(weather.weatherCode) ? 0.9 : 0,
    storm,
    temperature: weather.temperature ?? 12,
  });
  const deep = palette.deep[2];
  const isSun = sky.sunElevation > -3;
  const night = 1 - smoothstep(-11, -3, sky.sunElevation);
  return {
    sky: [
      readable(palette.skyTop, deep),
      readable(mix(palette.skyMid, palette.water, 0.3), deep),
      mix(palette.skyMid, palette.skyHorizon, 0.75),
    ],
    ridges: Array.from({ length: RIDGE_LAYERS }, (_, i) =>
      // Only the big number stands in front of it
      readable(mix(palette.mountainFar, palette.mountainNear, 0.25 + (0.75 * i) / (RIDGE_LAYERS - 1)), deep, 3),
    ),
    ground: readable(mix(palette.mountainNear, palette.shore, 0.45), deep, 7),
    cloudColor: palette.cloudLit,
    orbColor: isSun ? palette.sun : [0.93, 0.95, 1],
    glow: palette.glow,
    orb: {
      x: isSun ? sky.sunX : sky.moonX,
      y: isSun ? sky.sunY : sky.moonY,
      isSun,
      light: (1 - 0.85 * smoothstep(0.4, 1, cloud)) * (1 - 0.6 * Math.max(rain, snow)),
    },
    stars: night * (1 - smoothstep(0.25, 0.95, cloud)),
    cloud,
    rain,
    snow,
  };
}

/** Background without landscape, for the low rows while editing */
export const placeGradient = (scene: PlaceScene): string =>
  `linear-gradient(100deg, ${toCss(scene.sky[0])}, ${toCss(scene.sky[1])} 60%, ${toCss(scene.ground)})`;

/** The picture shows the middle of the profile, like the phone in the header of the page */
const FROM = Math.floor(RIDGE_COLUMNS * 0.22);
const TO = Math.ceil(RIDGE_COLUMNS * 0.78);
const STEP = 3;

/** Mountain ranges as areas, the ridges start at `ground` and grow upward */
export function ridgePaths(terrain: Terrain, width: number, ground: number, scale: number): string[] {
  return Array.from({ length: RIDGE_LAYERS }, (_, layer) => {
    const points: string[] = [];
    for (let c = FROM; c <= TO; c += STEP) {
      const x = ((c - FROM) / (TO - FROM)) * width;
      points.push(`${x.toFixed(1)} ${(ground - terrain.heights[layer * RIDGE_COLUMNS + c] * scale).toFixed(1)}`);
    }
    return `M0 ${ground + 1}L${points.join('L')}L${width} ${ground + 1}Z`;
  });
}

/** Fixed points per place, for stars and drops */
export function scatter(seed: number, count: number, width: number, height: number): { x: number; y: number; r: number }[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, () => ({
    x: Math.round(random() * width),
    y: Math.round(random() * height),
    r: 0.5 + random() * 0.8,
  }));
}
