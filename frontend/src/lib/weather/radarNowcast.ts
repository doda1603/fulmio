import { t } from '@lingui/core/macro';
import { config } from '../config';
import { detectHazards, konradCellHazards } from './hazards';
import type { ThunderstormCellsPayload, WeatherData } from './types';
import {
  applyRadarNowcast,
  parseRadarNowcast,
  type RadarNowcastPayload,
} from './applyRadarNowcast';

const NOWCAST_TIMEOUT_MS = 8000;
const NOWCAST_MAP_TIMEOUT_MS = 15000;

export async function fetchRadarNowcast(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<RadarNowcastPayload | null> {
  const qLat = lat.toFixed(2);
  const qLon = lon.toFixed(2);
  const url = `${config.apiBaseUrl}/weather/nowcast?lat=${encodeURIComponent(qLat)}&lon=${encodeURIComponent(qLon)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NOWCAST_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) return null;
    return (await resp.json()) as RadarNowcastPayload;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function fetchThunderstormCells(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<ThunderstormCellsPayload | null> {
  const qLat = lat.toFixed(2);
  const qLon = lon.toFixed(2);
  const url = `${config.apiBaseUrl}/weather/thunderstorm-cells?lat=${encodeURIComponent(qLat)}&lon=${encodeURIComponent(qLon)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NOWCAST_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) return null;
    return (await resp.json()) as ThunderstormCellsPayload;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export interface NowcastMapFrame {
  time: string;
  pngBase64: string;
}

export type NowcastMapCorner = [number, number];

export interface NowcastMapPayload {
  available: boolean;
  message?: string;
  center?: { lat: number; lon: number };
  km?: number;
  coordinates?: NowcastMapCorner[];
  frames?: NowcastMapFrame[];
  /** Missing where the radar does not cover enough of the section */
  precip?: NowcastMapPrecip;
}

/** What all frames together show */
export interface NowcastMapPrecip {
  /** Distance to the nearest wet spot, missing if there is none */
  nearestKm?: number;
  /** wet area in the wettest frame */
  peakKm2: number;
}

/** Up to here these are isolated patches, often just clutter echoes: 0.4 % of the map, together a 10 km square */
const SPARSE_KM2 = 100;
/** From here on the precipitation lies outside the visible part of the map on a phone */
const FAR_KM = 30;

/**
 * Why little or nothing can be seen on the radar map, null if enough is happening there. Without the sentence,
 * a dry situation looks like an animation that is not running.
 */
export function radarHint({ precip, km = 160 }: NowcastMapPayload): string | null {
  if (!precip) return null;
  const { nearestKm, peakKm2 } = precip;
  if (peakKm2 === 0 || nearestKm === undefined) return t`Kein Niederschlag im Umkreis von ${km / 2} km in den nächsten 2 Stunden`;
  const far = nearestKm >= FAR_KM ? Math.round(nearestKm / 5) * 5 : null;
  if (peakKm2 <= SPARSE_KM2) return far ? t`Nur vereinzelt Niederschlag, der nächste rund ${far} km entfernt` : t`Nur vereinzelt Niederschlag`;
  return far ? t`Nächster Niederschlag rund ${far} km entfernt` : null;
}

export async function fetchNowcastMap(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<NowcastMapPayload | null> {
  const qLat = lat.toFixed(2);
  const qLon = lon.toFixed(2);
  const url = `${config.apiBaseUrl}/weather/nowcast/map?lat=${encodeURIComponent(qLat)}&lon=${encodeURIComponent(qLon)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NOWCAST_MAP_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) return null;
    return (await resp.json()) as NowcastMapPayload;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Satellite cloud overlay around a location (white PNG, opacity = cloud density). */
export interface CloudMapPayload {
  available: boolean;
  message?: string;
  source?: string;
  time?: string;
  coordinates?: NowcastMapCorner[];
  pngBase64?: string;
  /** Cloud drift in degrees per hour; missing if it could not be determined. */
  motion?: { lonPerHour: number; latPerHour: number };
}

/** Image corners of the clouds, shifted by the cloud drift up to `atMs` (never back before the capture). */
export function driftedCloudCorners(data: CloudMapPayload, atMs: number): NowcastMapCorner[] | null {
  const corners = data.coordinates;
  if (corners?.length !== 4) return null;
  const taken = data.time ? new Date(data.time).getTime() : NaN;
  if (!data.motion || !Number.isFinite(taken) || !Number.isFinite(atMs)) return corners;
  const hours = Math.max(0, atMs - taken) / 3_600_000;
  const dLon = data.motion.lonPerHour * hours;
  const dLat = data.motion.latPerHour * hours;
  return corners.map(([lo, la]) => [lo + dLon, la + dLat] as NowcastMapCorner);
}

/** Upper wind that carries the clouds: where it blows to (0 = north) and how fast. */
export interface CloudSteering {
  headingDeg: number;
  speedKmh: number;
}

/**
 * Upper wind as a query (`&heading=&kmh=`), rounded to 10° and 5 km/h so that
 * similar requests hit the same cache. Empty without usable wind.
 */
export function steeringQuery(wind: CloudSteering | null | undefined): string {
  if (!wind || !Number.isFinite(wind.headingDeg) || !Number.isFinite(wind.speedKmh)) return '';
  const kmh = Math.round(wind.speedKmh / 5) * 5;
  if (kmh <= 0) return '';
  const heading = (((Math.round(wind.headingDeg / 10) * 10) % 360) + 360) % 360;
  return `&heading=${heading}&kmh=${kmh}`;
}

/**
 * Cloud image around the place. With `wind` the server uses the upper wind if the
 * cloud drift cannot be determined from the satellite image or does not match it.
 */
export async function fetchCloudMap(
  lat: number,
  lon: number,
  signal?: AbortSignal,
  wind?: CloudSteering | null,
): Promise<CloudMapPayload | null> {
  const qLat = lat.toFixed(2);
  const qLon = lon.toFixed(2);
  const url = `${config.apiBaseUrl}/weather/clouds/map?lat=${encodeURIComponent(qLat)}&lon=${encodeURIComponent(qLon)}${steeringQuery(wind)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NOWCAST_MAP_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) return null;
    return (await resp.json()) as CloudMapPayload;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * DWD radar colour scale (maps.dwd.de "Niederschlagsradar"): lower bound in
 * mm/h and colour. Must match radarClasses in the backend.
 */
export const RADAR_CLASSES: ReadonlyArray<{ from: number; color: string }> = [
  { from: 0.1, color: '#33ffff' },
  { from: 0.2, color: '#1acc9a' },
  { from: 0.4, color: '#019934' },
  { from: 1, color: '#4db31b' },
  { from: 2, color: '#99cc01' },
  { from: 3, color: '#cce601' },
  { from: 5, color: '#ffff01' },
  { from: 7.5, color: '#ffc401' },
  { from: 10, color: '#ff8901' },
  { from: 15, color: '#ff4501' },
  { from: 30, color: '#fe0000' },
  { from: 45, color: '#e5004c' },
  { from: 75, color: '#cc0098' },
  { from: 100, color: '#6600cb' },
  { from: 150, color: '#0000fe' },
];

/** DWD colour for a rain rate in mm/h, or null when below 0.1 mm/h. */
export function radarClassColor(rateMmH: number): string | null {
  let color: string | null = null;
  for (const c of RADAR_CLASSES) {
    if (rateMmH >= c.from) color = c.color;
    else break;
  }
  return color;
}

/** Overlay DWD radar precipitation on Open-Meteo display data; recompute hazards. */
export async function withRadarNowcast<T extends WeatherData>(
  data: T,
  signal?: AbortSignal,
): Promise<T> {
  const [raw, cellsPayload] = await Promise.all([
    fetchRadarNowcast(data.location.latitude, data.location.longitude, signal),
    fetchThunderstormCells(data.location.latitude, data.location.longitude, signal),
  ]);
  const nowcast = parseRadarNowcast(raw);
  const merged = applyRadarNowcast(data, nowcast);

  let hazards = detectHazards(merged);
  const cellHazards = konradCellHazards(cellsPayload?.available ? cellsPayload.cells : undefined);
  if (cellHazards.length > 0) {
    // Radar-tracked cell beats model indices: drop the heuristic thunder hazards.
    hazards = hazards.filter(
      (h) => !h.id.startsWith('lightning-window-') && !h.id.startsWith('thunder-fallback-pressure-'),
    );
    hazards = [...cellHazards, ...hazards];
  }
  return {
    ...merged,
    nowcastPrecipType: raw?.precipType ?? merged.nowcastPrecipType,
    thunderstormCells: cellsPayload?.available ? (cellsPayload.cells ?? []) : merged.thunderstormCells,
    hazards,
  };
}
