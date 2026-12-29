import type { WeatherData } from '../types';
import { buildConditions } from '../currentConditions';
import { overlayNowcastOnSnapshot } from '../applyRadarNowcast';
import { getTerrainType, isCoastalRegion } from '../consensusTerrain';
import type { HourlyMiniTimelinePoint } from '../hourlyMiniTimeline';
import { fogVisibilityAt, isStormWind } from '../icons';
import { precipKindOfIcon } from '../precipKind';
import { skySceneFor } from '../skyScene';
import { finiteOrNull } from '../utils';
import { buildVirtualCurrent, getSelectedDayIndex } from '../virtualCurrent';
import { snowDepthNowCm } from '../winter';
import { clamp01, smoothstep } from './palette';
import { arcPosition, solarElevation, solarHourAngle, sunPhase } from './sun';

// Weather data becomes the state of the landscape: per hour a flat set of numbers that can be
// blended smoothly between. Which precipitation falls comes from the icon of the hour,
// so that image and icon never show different things.

/** Everything that changes while traveling through the hours. Numbers only, so that it can be blended. */
export interface WorldMoment {
  temperature: number;
  /** 0–1 */
  cloud: number;
  rain: number;
  snow: number;
  fog: number;
  storm: number;
  /** 1 with storm gusts, otherwise 0 */
  gale: number;
  rainbow: number;
  /** -1 to 1, sign = direction in the image */
  wind: number;
  snowCover: number;
  /** Snow line of the mountains in m */
  snowLine: number;
  /** Elevation of the sun in degrees */
  sunElevation: number;
  /** Position in the image: x from 0 (left) to 1, y 0 = horizon, 1 = highest point */
  sunX: number;
  sunY: number;
  moonX: number;
  moonY: number;
  warmNight: number;
}

export interface WorldPlace {
  latitude: number;
  longitude: number;
}

const SYNODIC_DAYS = 29.53059;
const NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);
const DAY_MS = 86_400_000;

/** Moon age 0–1: 0 new moon, 0.5 full moon */
export function moonAge(time: Date): number {
  const days = (time.getTime() - NEW_MOON_MS) / DAY_MS / SYNODIC_DAYS;
  return days - Math.floor(days);
}

/** Annual cycle: 1 = mid-February (northern hemisphere) or mid-August (southern), 0 = half a year later */
function winterness(time: Date, latitude: number): number {
  const start = Date.UTC(time.getUTCFullYear(), 0, 1);
  const day = (time.getTime() - start) / DAY_MS;
  const phase = Math.cos(((day - 45) / 365.25) * 2 * Math.PI);
  return 0.5 + 0.5 * (latitude < 0 ? -phase : phase);
}

const at = (stops: readonly (readonly [number, number])[], v: number): number => {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [x, y] = stops[i];
    const [x0, y0] = stops[i - 1];
    if (v <= x) return y0 + ((y - y0) * (v - x0)) / (x - x0);
  }
  return stops[stops.length - 1][1];
};

/**
 * Usual snow line of the mountains in m by latitude and season. Only for the image: the models
 * provide the snow depth at the place, not on the peaks around it.
 */
export function seasonalSnowLine(latitude: number, time: Date): number {
  const lat = Math.abs(latitude);
  const summer = at([[0, 5200], [30, 5200], [47, 3000], [60, 1600], [70, 700], [90, 0]], lat);
  const drop = at([[0, 0], [20, 200], [32, 2400], [47, 2000], [60, 1500], [70, 700], [90, 0]], lat);
  return summer - drop * winterness(time, latitude);
}

/** 0 conifer, 1 broadleaf tree, 2 palm */
export function treesAt(latitude: number): number {
  const lat = Math.abs(latitude);
  if (lat < 24) return 2;
  return lat < 42 ? 1 : 0;
}

/** How mountainous the invented landscape is until the real terrain is there (0 flat, 1 high mountains) */
export function reliefAt(latitude: number, longitude: number, elevation: number | null): number {
  if (getTerrainType(latitude, longitude, elevation ?? undefined) === 'complex') return 0.95;
  if (isCoastalRegion(latitude, longitude)) return 0.12;
  return 0.25 + 0.5 * smoothstep(150, 700, elevation ?? 0);
}

/** Intensity in the image from mm per hour: drizzle is visible, heavy rain fills the image */
export function precipIntensity(mm: number): number {
  return mm < 0.05 ? 0 : clamp01(0.25 + Math.sqrt(mm) / 2.2);
}

/** Position of sun and moon. The moon trails the sun by its age, that is good enough for the image. */
export function celestialAt(
  time: Date,
  place: WorldPlace,
): Pick<WorldMoment, 'sunElevation' | 'sunX' | 'sunY' | 'moonX' | 'moonY'> {
  const southern = place.latitude < 0;
  const sun = arcPosition(sunPhase(time, place.latitude, place.longitude), southern);
  const behind = solarHourAngle(time, place.longitude) - moonAge(time) * 360;
  const angle = ((((behind + 180) % 360) + 360) % 360) - 180;
  const phase = angle >= -90 ? (angle + 90) / 180 : 2 + (angle + 90) / 180;
  const moon = arcPosition(phase, southern);
  return {
    sunElevation: solarElevation(time, place.latitude, place.longitude),
    sunX: sun.x,
    sunY: sun.y,
    moonX: moon.x,
    moonY: moon.y,
  };
}

interface WeatherInput {
  icon: string;
  cloudCover: number;
  precipitation: number;
  temperature: number;
  windSpeed: number;
  windDirection: number;
  windGusts: number;
  visibility: number | null;
  rainbow: boolean;
  snowCover: number;
  snowLine: number;
}

function weatherPart(input: WeatherInput, time: Date, place: WorldPlace): Omit<WorldMoment, keyof ReturnType<typeof celestialAt>> {
  const kind = precipKindOfIcon(input.icon);
  const amount = kind ? Math.max(0.3, precipIntensity(input.precipitation)) : 0;
  const thunder = kind === 'thunder';
  const snowy = kind === 'snow' ? 1 : kind === 'sleet' ? 0.55 : 0;
  const visibility = input.visibility ?? Infinity;
  const fog = kind ? 0 : visibility < 1000 ? 0.9 : 0.35 * (1 - smoothstep(1000, 5000, visibility));
  // Looking toward the midday sun: in the northern hemisphere west is on the right, a west wind blows to the left
  const eastwest = Math.sin((input.windDirection * Math.PI) / 180) * (place.latitude < 0 ? -1 : 1);
  const strength = 0.1 + 0.9 * clamp01(input.windSpeed / 60);
  return {
    temperature: input.temperature,
    cloud: clamp01(Math.max(input.cloudCover / 100, kind ? 0.72 : 0, thunder ? 0.95 : 0)),
    rain: amount * (1 - snowy),
    snow: amount * snowy,
    fog,
    storm: thunder ? 1 : 0,
    gale: isStormWind(input.windSpeed, input.windGusts) ? 1 : 0,
    rainbow: input.rainbow ? 1 : 0,
    wind: (eastwest < 0 ? -1 : 1) * strength * (0.35 + 0.65 * Math.abs(eastwest)),
    snowCover: input.snowCover,
    snowLine: input.snowLine,
    warmNight: !kind && input.temperature >= 13 && winterness(time, place.latitude) < 0.4 ? 1 : 0,
  };
}

/** One state per column of the hour strip, the first is "Jetzt" from measurement and radar */
export function buildWorldMoments(
  weatherData: WeatherData,
  points: readonly HourlyMiniTimelinePoint[],
  now: Date,
): WorldMoment[] {
  const h = weatherData.hourly;
  const place = weatherData.location;
  const depth = snowDepthNowCm(weatherData, now) ?? 0;
  let fresh = 0;

  return points.map((point) => {
    const i = point.index;
    const slot = point.isNow ? null : ({ source: 'hourly', index: i } as const);
    const time = point.isNow ? now : point.time;
    const snapshot = overlayNowcastOnSnapshot(weatherData, buildVirtualCurrent(weatherData, slot), time);
    const conditions = buildConditions(weatherData, snapshot, i);
    const scene = skySceneFor(weatherData, snapshot, conditions, i, getSelectedDayIndex(weatherData, i));

    const falling = precipKindOfIcon(point.icon);
    if (falling === 'snow') fresh += finiteOrNull(h.snowfall?.[i]) ?? 0;
    // Where it is snowing right now, the line is at most at the place
    const freezing = finiteOrNull(h.freezingLevelHeight?.[i]);
    const seasonal = seasonalSnowLine(place.latitude, time);
    const wetLine = falling && freezing !== null ? freezing - 300 : Infinity;

    return {
      ...celestialAt(time, place),
      ...weatherPart(
        {
          icon: point.icon,
          cloudCover: conditions.cloudCover,
          precipitation: point.precipitation,
          temperature: point.isNow ? snapshot.temperature : point.temperature,
          windSpeed: snapshot.windSpeed,
          windDirection: snapshot.windDirection,
          windGusts: snapshot.windGusts,
          visibility: fogVisibilityAt(weatherData, i),
          rainbow: scene.rainbow,
          snowCover: Math.max(smoothstep(0.5, 4, depth), smoothstep(0.4, 2.5, fresh)),
          snowLine: Math.min(seasonal, wetLine),
        },
        time,
        place,
      ),
    };
  });
}

/** Sky by the clock as long as there is no weather data */
export function idleMoment(time: Date, place: WorldPlace): WorldMoment {
  return {
    ...celestialAt(time, place),
    temperature: 12,
    cloud: 0.35,
    rain: 0,
    snow: 0,
    fog: 0,
    storm: 0,
    gale: 0,
    rainbow: 0,
    wind: 0.2,
    snowCover: 0,
    snowLine: seasonalSnowLine(place.latitude, time),
    warmNight: 0,
  };
}

export function mixMoments(a: WorldMoment, b: WorldMoment, t: number): WorldMoment {
  const out = { ...a };
  for (const key of Object.keys(a) as (keyof WorldMoment)[]) out[key] = a[key] + (b[key] - a[key]) * t;
  return out;
}

/** State at a position of the strip, also between two hours */
export function momentAt(moments: readonly WorldMoment[], position: number): WorldMoment | null {
  if (!moments.length) return null;
  const p = Math.max(0, Math.min(moments.length - 1, position));
  const i = Math.min(moments.length - 1, Math.floor(p));
  const next = moments[i + 1];
  return next ? mixMoments(moments[i], next, p - i) : moments[i];
}

/** Largest distance between two states, to detect still images */
export function momentDistance(a: WorldMoment, b: WorldMoment): number {
  let most = 0;
  for (const key of Object.keys(a) as (keyof WorldMoment)[]) {
    const scale = key === 'snowLine' ? 1000 : key === 'temperature' || key === 'sunElevation' ? 10 : 1;
    most = Math.max(most, Math.abs(a[key] - b[key]) / scale);
  }
  return most;
}
