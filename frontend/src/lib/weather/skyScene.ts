import type { WeatherData } from './types';
import type { Conditions } from './currentConditions';
import { finiteOrNull } from './utils';

// Sky according to the weather: one scene per point in time, from which the hero card
// draws gradient, sun, moon, stars, clouds and rainbow.

export type SkySceneKey =
  | 'clear'
  | 'partly'
  | 'overcast'
  | 'rain'
  | 'storm'
  | 'snow'
  | 'fog'
  | 'golden'
  | 'dusk'
  | 'dawn'
  | 'night'
  | 'nightCloudy';

export const SKY_SCENE_KEYS: readonly SkySceneKey[] = [
  'clear',
  'partly',
  'overcast',
  'rain',
  'storm',
  'snow',
  'fog',
  'golden',
  'dusk',
  'dawn',
  'night',
  'nightCloudy',
];

/**
 * Color stops from top to bottom. All stops are dark enough for white text
 * at 85 % opacity to reach at least 4.5:1.
 */
export const SKY_STOPS: Record<SkySceneKey, readonly [string, string, string]> = {
  clear: ['#0a4aa8', '#0b5c94', '#0c4a6e'],
  partly: ['#1d4ed8', '#1e40af', '#334155'],
  overcast: ['#475569', '#334155', '#1e293b'],
  rain: ['#334155', '#1e293b', '#0f172a'],
  storm: ['#3b0764', '#1e1b4b', '#0b0a1a'],
  snow: ['#475569', '#52627a', '#334155'],
  fog: ['#52525b', '#475569', '#3f3f46'],
  golden: ['#1e3a8a', '#6b21a8', '#9a3412'],
  dusk: ['#0f172a', '#3b0764', '#9d174d'],
  dawn: ['#172554', '#5b21b6', '#9a3412'],
  night: ['#020617', '#0b1739', '#1e3a5f'],
  nightCloudy: ['#1e293b', '#111827', '#0f172a'],
};

export function skyGradient(key: SkySceneKey, angle = 165): string {
  const [top, mid, bottom] = SKY_STOPS[key];
  return `linear-gradient(${angle}deg, ${top} 0%, ${mid} 55%, ${bottom} 100%)`;
}

/** Cloud color per scene (RGB): white by day, warm in evening light, gray in rain */
export const SKY_CLOUD_RGB: Record<SkySceneKey, string> = {
  clear: '255 255 255',
  partly: '255 255 255',
  overcast: '226 232 240',
  rain: '148 163 184',
  storm: '124 116 168',
  snow: '241 245 249',
  fog: '228 228 231',
  golden: '255 214 170',
  dusk: '232 170 204',
  dawn: '255 200 190',
  night: '170 182 220',
  nightCloudy: '148 163 184',
};

/** Strength of the warm glow above the horizon in evening and morning light */
export const SKY_HORIZON_GLOW: Partial<Record<SkySceneKey, number>> = { golden: 1, dawn: 0.85, dusk: 0.6 };

/**
 * Lit part of the moon as an SVG path in a 32 box (center 16/16, radius 13): outer edge
 * of one half, back along the shadow boundary. Empty at new moon. `illumination` in percent.
 */
export function moonLitPath(illumination: number, waxing: boolean): string {
  const k = Math.max(0, Math.min(1, illumination / 100));
  if (k <= 0.02) return '';
  if (k >= 0.98) return 'M16 3A13 13 0 1 1 16 29A13 13 0 1 1 16 3Z';
  const rx = Math.abs(1 - 2 * k) * 13;
  const limbSweep = waxing ? 1 : 0;
  const back = k < 0.5 ? 1 - limbSweep : limbSweep;
  return `M16 3A13 13 0 0 ${limbSweep} 16 29A${rx.toFixed(2)} 13 0 0 ${back} 16 3Z`;
}

/** Sun or moon in the sky of the displayed point in time. */
export interface CelestialPosition {
  body: 'sun' | 'moon';
  /** Path across the sky: 0 = rise, 1 = set */
  progress: number;
  /** Altitude 0–1, 1 = highest point */
  altitude: number;
}

const DAY_MS = 86_400_000;

/**
 * By day the sun moves across the sky from rise to set, at night the
 * moon from sunset to sunrise. The forecast does not know moonrise and moonset,
 * the night as an arc is enough for the picture.
 */
export function celestialPosition(
  time: Date,
  sunrise: Date | null,
  sunset: Date | null,
  isDay: boolean,
): CelestialPosition {
  const t = time.getTime();
  const rise = sunrise?.getTime() ?? NaN;
  const set = sunset?.getTime() ?? NaN;
  const arc = (body: 'sun' | 'moon', from: number, to: number): CelestialPosition => {
    const progress = clamp01((t - from) / (to - from));
    return { body, progress, altitude: Math.sin(Math.PI * progress) };
  };

  if (!Number.isFinite(t) || !Number.isFinite(rise) || !Number.isFinite(set) || set <= rise) {
    return { body: isDay ? 'sun' : 'moon', progress: 0.5, altitude: 1 };
  }
  if (t >= rise && t <= set) return arc('sun', rise, set);
  if (t > set) return arc('moon', set, rise + DAY_MS);
  return arc('moon', set - DAY_MS, rise);
}

export interface SkySceneInput {
  time: Date;
  isDay: boolean;
  /** Cloud cover in % */
  cloudCover: number;
  /** Precipitation in mm/h */
  precipitation: number;
  /** Snowfall in cm/h */
  snowfall: number;
  weatherCode: number | null;
  thunderstormProbability: number | null;
  sunrise: Date | null;
  sunset: Date | null;
  /** Precipitation of the two hours before in mm (for the rainbow) */
  recentPrecipitation: number;
}

export interface SkyScene {
  key: SkySceneKey;
  /** Opacity 0–1 of the individual layers */
  sun: number;
  /** Sun is low on the horizon (morning and evening light) */
  sunLow: boolean;
  moon: number;
  stars: number;
  clouds: number;
  rainbow: boolean;
}

const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
const FOG_CODES = new Set([45, 48]);

const WET_MMH = 0.1;
const SNOW_CMH = 0.05;
const THUNDER_PROBABILITY = 60;
const RAINBOW_RECENT_MM = 0.3;

// Time window around sunrise and sunset in minutes
const GOLDEN_BEFORE_SUNSET = 75;
const DUSK_AFTER_SUNSET = 45;
const DAWN_BEFORE_SUNRISE = 40;
const DAWN_AFTER_SUNRISE = 50;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function minutesBetween(from: Date | null, to: Date): number | null {
  if (!from) return null;
  const ms = to.getTime() - from.getTime();
  return Number.isFinite(ms) ? ms / 60_000 : null;
}

function sceneKey(input: SkySceneInput): SkySceneKey {
  const code = input.weatherCode ?? -1;
  const cloud = input.cloudCover;

  if ((code >= 95 && code <= 99) || (input.thunderstormProbability ?? 0) >= THUNDER_PROBABILITY) {
    return 'storm';
  }
  if (input.snowfall > SNOW_CMH || SNOW_CODES.has(code)) return 'snow';
  if (input.precipitation >= WET_MMH || RAIN_CODES.has(code)) return 'rain';
  if (FOG_CODES.has(code)) return 'fog';

  // Negative: the point in time is before the event
  const sinceSunset = minutesBetween(input.sunset, input.time);
  const sinceSunrise = minutesBetween(input.sunrise, input.time);
  if (sinceSunset !== null && sinceSunset < 0 && sinceSunset >= -GOLDEN_BEFORE_SUNSET && cloud < 75) {
    return 'golden';
  }
  if (sinceSunset !== null && sinceSunset >= 0 && sinceSunset <= DUSK_AFTER_SUNSET && cloud < 85) {
    return 'dusk';
  }
  if (
    sinceSunrise !== null &&
    sinceSunrise >= -DAWN_BEFORE_SUNRISE &&
    sinceSunrise <= DAWN_AFTER_SUNRISE &&
    cloud < 85
  ) {
    return 'dawn';
  }

  if (!input.isDay) return cloud >= 70 ? 'nightCloudy' : 'night';
  if (cloud >= 80) return 'overcast';
  if (cloud >= 35) return 'partly';
  return 'clear';
}

/** Scene of a point in time: gradient and opacity of the sky layers. */
export function buildSkyScene(input: SkySceneInput): SkyScene {
  const key = sceneKey(input);
  const cloud = clamp01(input.cloudCover / 100);

  const sun: Partial<Record<SkySceneKey, number>> = {
    clear: 1,
    partly: 0.6,
    overcast: 0.15,
    golden: 0.9,
    dawn: 0.6,
  };
  const moon: Partial<Record<SkySceneKey, number>> = { night: 1, nightCloudy: 0.35, dusk: 0.5 };
  const stars: Partial<Record<SkySceneKey, number>> = {
    night: clamp01(1 - input.cloudCover / 85),
    nightCloudy: 0.1,
    dusk: 0.35,
    dawn: 0.15,
  };
  const clouds: Partial<Record<SkySceneKey, number>> = {
    rain: 0.9,
    storm: 0.8,
    snow: 0.7,
    fog: 0.6,
  };

  const sunny = key === 'clear' || key === 'partly' || key === 'golden';
  const rainbow =
    sunny &&
    input.isDay &&
    input.precipitation < WET_MMH &&
    input.recentPrecipitation >= RAINBOW_RECENT_MM &&
    input.cloudCover < 75;

  return {
    key,
    sun: sun[key] ?? 0,
    sunLow: key === 'golden' || key === 'dawn',
    moon: moon[key] ?? 0,
    stars: stars[key] ?? 0,
    clouds: clouds[key] ?? cloud * 0.9,
    rainbow,
  };
}

/**
 * Scene for the displayed time of the hero card. `snapshot` is the momentary value
 * (possibly overlaid with the radar), `conditions` the weather situation derived
 * from it, `hourIndex`/`dayIndex` the matching hour or day.
 */
export function skySceneFor(
  weatherData: WeatherData,
  snapshot: WeatherData['current'],
  conditions: Pick<Conditions, 'isDay' | 'cloudCover' | 'precipitation' | 'thunderstormProbability'>,
  hourIndex: number,
  dayIndex: number,
): SkyScene {
  let recent = 0;
  for (let i = Math.max(0, hourIndex - 2); i < hourIndex; i++) {
    recent += finiteOrNull(weatherData.hourly.precipitation?.[i]) ?? 0;
  }
  return buildSkyScene({
    time: snapshot.time,
    isDay: conditions.isDay,
    cloudCover: conditions.cloudCover,
    precipitation: conditions.precipitation,
    snowfall: snapshot.snowfall,
    weatherCode: snapshot.weatherCode,
    thunderstormProbability: conditions.thunderstormProbability,
    sunrise: weatherData.daily.sunrise?.[dayIndex] ?? null,
    sunset: weatherData.daily.sunset?.[dayIndex] ?? null,
    recentPrecipitation: recent,
  });
}
