import { locale } from './i18n/language';
import { t } from '@lingui/core/macro';
import { isCoastalRegion } from './coastalRegions';
import { isInlandLake } from './lakeRegions';
import {
  addDaysToDateKey,
  getDateKeyInTimezone,
  getRelativeDayLabel,
  zonedMidnight,
} from './weather/utils';

const MARINE_API = 'https://marine-api.open-meteo.com/v1/marine';
const CACHE_TTL_MS = 20 * 60 * 1000;

export type TideExtremumType = 'high' | 'low';

export interface TideEvent {
  type: TideExtremumType;
  time: Date;
  heightM: number;
}

export interface MarineTideProxy {
  /** Distance from user position to the model grid point (km) */
  distanceKm: number;
  modelLat: number;
  modelLon: number;
}

export interface MarineTideData {
  available: boolean;
  message?: string;
  /**
   * Why there is no data: `no-coast` and `no-data` apply to the place permanently,
   * `error` was just a failed request.
   */
  reason?: 'no-coast' | 'no-data' | 'error';
  timezone?: string;
  /** Hourly timestamps (real instants; format with `timezone`) */
  times: Date[];
  /** Sea level in metres above global mean sea level */
  heightsM: number[];
  extrema: TideEvent[];
  /** Next upcoming high/low from now */
  nextEvents: TideEvent[];
  /** Set when inner fjords have no grid – data from nearest open-ocean cell */
  proxy?: MarineTideProxy;
}

interface MarineApiResponse {
  hourly?: {
    /** Unix seconds (`timeformat=unixtime`) */
    time?: number[];
    sea_level_height_msl?: (number | null)[];
  };
  timezone?: string;
  error?: boolean;
  reason?: string;
}

let cache: {
  lat: number;
  lon: number;
  ts: number;
  data: MarineTideData;
} | null = null;

function smooth3(values: number[]): number[] {
  if (values.length < 3) return [...values];
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    if (i === 0) {
      out.push((values[0] + values[1]) / 2);
    } else if (i === values.length - 1) {
      out.push((values[i - 1] + values[i]) / 2);
    } else {
      out.push((values[i - 1] + values[i] + values[i + 1]) / 3);
    }
  }
  return out;
}

/** Refine extremum time between three hourly samples (parabolic fit). */
function refineExtremumTime(times: Date[], heights: number[], index: number): Date {
  if (index <= 0 || index >= heights.length - 1) return times[index];

  const y0 = heights[index - 1];
  const y1 = heights[index];
  const y2 = heights[index + 1];
  if (!Number.isFinite(y0) || !Number.isFinite(y1) || !Number.isFinite(y2)) {
    return times[index];
  }

  const denom = y0 - 2 * y1 + y2;
  if (Math.abs(denom) < 1e-9) return times[index];

  let offset = 0.5 * (y0 - y2) / denom;
  offset = Math.max(-0.35, Math.min(0.35, offset));

  const t0 = times[index - 1].getTime();
  const t1 = times[index].getTime();
  const t2 = times[index + 1].getTime();
  const stepMs = t1 - t0 > 0 ? t1 - t0 : t2 - t1;
  const refined = new Date(t1 + offset * stepMs);
  const lo = Math.min(t0, t2);
  const hi = Math.max(t0, t2);
  return new Date(Math.max(lo, Math.min(hi, refined.getTime())));
}

function minProminenceForRange(range: number): number {
  if (range < 0.15) {
    return Math.max(0.008, range * 0.06);
  }
  return Math.max(0.003, range * 0.015);
}

function nearestIndexForTime(times: Date[], timeMs: number): number {
  let bestIdx = 0;
  let best = Infinity;
  for (let j = 0; j < times.length; j++) {
    const d = Math.abs(times[j].getTime() - timeMs);
    if (d < best) {
      best = d;
      bestIdx = j;
    }
  }
  return bestIdx;
}

function eventProminence(event: TideEvent, smoothed: number[], times: Date[]): number {
  const i = nearestIndexForTime(times, event.time.getTime());
  if (i <= 0 || i >= smoothed.length - 1) return 0;
  const prev = smoothed[i - 1];
  const cur = smoothed[i];
  const next = smoothed[i + 1];
  if (!Number.isFinite(cur)) return 0;
  if (event.type === 'high') {
    return cur - Math.min(prev, next);
  }
  return Math.max(prev, next) - cur;
}

const MIN_EXTREMA_GAP_MS = 90 * 60 * 1000;

function isStrongerExtremum(a: TideEvent, b: TideEvent): boolean {
  if (a.type === 'high') {
    return a.heightM > b.heightM;
  }
  return a.heightM < b.heightM;
}

/** Collapse events that are too close (including opposite types at the same half-hour). */
export function sanitizeTideExtrema(
  events: TideEvent[],
  smoothed: number[],
  times: Date[]
): TideEvent[] {
  if (events.length === 0) return [];

  let out = [...events].sort((a, b) => a.time.getTime() - b.time.getTime());

  const collapsed: TideEvent[] = [];
  for (const c of out) {
    const last = collapsed[collapsed.length - 1];
    if (!last) {
      collapsed.push(c);
      continue;
    }
    const gap = c.time.getTime() - last.time.getTime();
    if (gap >= MIN_EXTREMA_GAP_MS) {
      collapsed.push(c);
      continue;
    }
    if (last.type === c.type) {
      if (isStrongerExtremum(c, last)) {
        collapsed[collapsed.length - 1] = c;
      }
      continue;
    }
    const promLast = eventProminence(last, smoothed, times);
    const promCur = eventProminence(c, smoothed, times);
    if (promCur > promLast) {
      collapsed[collapsed.length - 1] = c;
    }
  }
  out = collapsed;

  const alternating: TideEvent[] = [];
  for (const c of out) {
    const last = alternating[alternating.length - 1];
    if (last && last.type === c.type) {
      if (isStrongerExtremum(c, last)) {
        alternating[alternating.length - 1] = c;
      }
      continue;
    }
    alternating.push(c);
  }

  return alternating;
}

/** Derive high/low tide times from sea level curve (informational, not nautical). */
export function findTideExtrema(times: Date[], heights: number[]): TideEvent[] {
  if (times.length < 5 || heights.length !== times.length) return [];

  const smoothed = smooth3(heights);
  const finite = smoothed.filter(Number.isFinite);
  const range =
    finite.length > 0 ? Math.max(...finite) - Math.min(...finite) : 0;
  const minProminence = minProminenceForRange(range);

  const candidates: TideEvent[] = [];

  for (let i = 1; i < smoothed.length - 1; i++) {
    const prev = smoothed[i - 1];
    const cur = smoothed[i];
    const next = smoothed[i + 1];
    if (!Number.isFinite(cur)) continue;

    const isHigh =
      cur >= prev && cur >= next && cur - Math.min(prev, next) >= minProminence;
    const isLow =
      cur <= prev && cur <= next && Math.max(prev, next) - cur >= minProminence;

    if (isHigh) {
      candidates.push({
        type: 'high',
        time: refineExtremumTime(times, smoothed, i),
        heightM: cur,
      });
    } else if (isLow) {
      candidates.push({
        type: 'low',
        time: refineExtremumTime(times, smoothed, i),
        heightM: cur,
      });
    }
  }

  /** Merge duplicate same-type peaks from hourly noise (~semidiurnal period ~12 h). */
  const minSameTypeGapMs = 8 * 60 * 60 * 1000;
  const events: TideEvent[] = [];

  for (const c of candidates) {
    const last = events[events.length - 1];
    if (
      last &&
      last.type === c.type &&
      c.time.getTime() - last.time.getTime() < minSameTypeGapMs
    ) {
      if (c.type === 'high' ? c.heightM > last.heightM : c.heightM < last.heightM) {
        events[events.length - 1] = c;
      }
      continue;
    }
    events.push(c);
  }

  return sanitizeTideExtrema(events, smoothed, times);
}

function buildNextEvents(extrema: TideEvent[], now = new Date()): TideEvent[] {
  return extrema.filter((e) => e.time.getTime() > now.getTime()).slice(0, 4);
}

/** Coast yes, inland lake no (no tides there). */
export function shouldAttemptTideFetch(lat: number, lon: number): boolean {
  if (isInlandLake(lat, lon).onLake) return false;
  return isCoastalRegion(lat, lon);
}

/** Current sea level by linear interpolation. */
export function interpolateSeaLevelAt(
  times: Date[],
  heightsM: number[],
  at: Date = new Date()
): number | null {
  const t = at.getTime();
  for (let i = 0; i < times.length - 1; i++) {
    const t0 = times[i].getTime();
    const t1 = times[i + 1].getTime();
    if (t >= t0 && t <= t1) {
      const h0 = heightsM[i];
      const h1 = heightsM[i + 1];
      if (!Number.isFinite(h0) || !Number.isFinite(h1)) return null;
      const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
      return h0 + f * (h1 - h0);
    }
  }
  return null;
}

export type TidePhase = 'rising' | 'falling' | 'high' | 'low';

export function getCurrentTidePhase(
  times: Date[],
  heightsM: number[],
  extrema: TideEvent[],
  now = new Date()
): TidePhase | null {
  const nowMs = now.getTime();
  const past = extrema.filter((e) => e.time.getTime() <= nowMs);
  const future = extrema.filter((e) => e.time.getTime() > nowMs);
  const last = past[past.length - 1];
  const next = future[0];
  if (!last || !next) {
    const level = interpolateSeaLevelAt(times, heightsM, now);
    if (level == null) return null;
    const idx = times.findIndex((ti) => ti.getTime() > nowMs);
    if (idx <= 0) return null;
    return heightsM[idx] > heightsM[idx - 1] ? 'rising' : 'falling';
  }
  if (last.type === 'low' && next.type === 'high') return 'rising';
  if (last.type === 'high' && next.type === 'low') return 'falling';
  return last.type === 'high' ? 'high' : 'low';
}

export function tidePhaseLabel(phase: TidePhase): string {
  switch (phase) {
    case 'rising':
      return t`Steigend`;
    case 'falling':
      return t`Fallend`;
    case 'high':
      return t`Hochwasser`;
    case 'low':
      return t`Niedrigwasser`;
  }
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

/** Sample points for fjords where the direct sea cell has no tide data (~13–90 km). */
function buildMarineSamplePoints(lat: number, lon: number): { lat: number; lon: number }[] {
  const points: { lat: number; lon: number }[] = [{ lat, lon }];
  const steps = [0.12, 0.25, 0.5, 0.8];
  for (const d of steps) {
    for (const [dlat, dlon] of [
      [d, 0],
      [-d, 0],
      [0, d],
      [0, -d],
      [d, d],
      [d, -d],
      [-d, d],
      [-d, -d],
    ] as const) {
      points.push({ lat: lat + dlat, lon: lon + dlon });
    }
  }
  return points;
}

function parseMarineLocation(
  json: MarineApiResponse
): { times: Date[]; heightsM: number[]; timezone?: string } | null {
  if (json.error) return null;
  const rawTimes = json.hourly?.time ?? [];
  const rawHeights = json.hourly?.sea_level_height_msl ?? [];
  const times: Date[] = [];
  const heightsM: number[] = [];
  for (let i = 0; i < rawTimes.length; i++) {
    const h = rawHeights[i];
    if (h == null || Number.isNaN(h)) continue;
    times.push(new Date(rawTimes[i] * 1000));
    heightsM.push(h);
  }
  if (heightsM.length < 12) return null;
  return { times, heightsM, timezone: json.timezone };
}

async function fetchMarineBatch(
  points: { lat: number; lon: number }[],
  signal?: AbortSignal
): Promise<MarineApiResponse[]> {
  const params = new URLSearchParams({
    latitude: points.map((p) => String(p.lat)).join(','),
    longitude: points.map((p) => String(p.lon)).join(','),
    hourly: 'sea_level_height_msl',
    timezone: 'auto',
    timeformat: 'unixtime',
    forecast_days: '7',
    cell_selection: 'sea',
  });
  const resp = await fetch(`${MARINE_API}?${params}`, { signal });
  // Report as an error rather than "no data": an outage says nothing about the place
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const json = (await resp.json()) as MarineApiResponse | MarineApiResponse[];
  return Array.isArray(json) ? json : [json];
}

export async function fetchMarineTides(
  lat: number,
  lon: number,
  signal?: AbortSignal
): Promise<MarineTideData> {
  if (
    cache &&
    Math.abs(cache.lat - lat) < 0.05 &&
    Math.abs(cache.lon - lon) < 0.05 &&
    Date.now() - cache.ts < CACHE_TTL_MS
  ) {
    return cache.data;
  }

  const unavailable = (message: string, reason: MarineTideData['reason']): MarineTideData => ({
    available: false,
    message,
    reason,
    times: [],
    heightsM: [],
    extrema: [],
    nextEvents: [],
  });

  if (!shouldAttemptTideFetch(lat, lon)) {
    return unavailable(t`Keine Gezeiten (kein Küstengebiet)`, 'no-coast');
  }

  try {
    const samplePoints = buildMarineSamplePoints(lat, lon);
    const responses = await fetchMarineBatch(samplePoints, signal);

    let best: {
      parsed: { times: Date[]; heightsM: number[]; timezone?: string };
      modelLat: number;
      modelLon: number;
      distanceKm: number;
    } | null = null;

    for (let i = 0; i < responses.length && i < samplePoints.length; i++) {
      const parsed = parseMarineLocation(responses[i]);
      if (!parsed) continue;
      const p = samplePoints[i];
      const distanceKm = haversineKm(lat, lon, p.lat, p.lon);
      if (!best || distanceKm < best.distanceKm) {
        best = { parsed, modelLat: p.lat, modelLon: p.lon, distanceKm };
      }
    }

    if (!best) {
      return unavailable(t`Keine Gezeitendaten für diesen Fjord – Modell erreicht die Bucht nicht`, 'no-data');
    }

    const extrema = findTideExtrema(best.parsed.times, best.parsed.heightsM);
    const data: MarineTideData = {
      available: true,
      timezone: best.parsed.timezone,
      times: best.parsed.times,
      heightsM: best.parsed.heightsM,
      extrema,
      nextEvents: buildNextEvents(extrema),
      proxy:
        best.distanceKm > 1.5
          ? { distanceKm: best.distanceKm, modelLat: best.modelLat, modelLon: best.modelLon }
          : undefined,
    };

    cache = { lat, lon, ts: Date.now(), data };
    return data;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    console.warn('[Marine] Fetch failed:', e);
    return unavailable(t`Gezeitendaten konnten nicht geladen werden`, 'error');
  }
}

export function formatTideTime(d: Date, timeZone?: string): string {
  return d.toLocaleString(locale, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  });
}

export function tideTypeLabel(type: TideExtremumType): string {
  return type === 'high' ? t`Hochwasser` : t`Niedrigwasser`;
}

export interface TideDayGroup {
  dayStart: Date;
  heading: string;
  events: TideEvent[];
}

export function startOfLocalDay(d: Date = new Date()): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

export function formatTideDayHeading(
  d: Date,
  now: Date = new Date(),
  timeZone?: string
): string {
  if (timeZone) {
    const rel = getRelativeDayLabel(
      getDateKeyInTimezone(d, timeZone),
      getDateKeyInTimezone(now, timeZone)
    );
    if (rel) return rel;
    return d.toLocaleDateString(locale, {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      timeZone,
    });
  }
  const today = startOfLocalDay(now);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const dayStart = startOfLocalDay(d);

  if (dayStart.getTime() === today.getTime()) {
    return t`Heute`;
  }
  if (dayStart.getTime() === tomorrow.getTime()) {
    return t`Morgen`;
  }
  return d.toLocaleDateString(locale, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  });
}

export function formatTideClockTime(d: Date, timeZone?: string): string {
  return d.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  });
}

export interface GroupTideEventsByDayOptions {
  fromDay?: Date;
  dayCount?: number;
  now?: Date;
  /** Group by calendar day of this IANA zone (location) instead of the browser zone. */
  timeZone?: string;
}

/** Group high/low events by local calendar day within a sliding window. */
export function groupTideEventsByDay(
  events: TideEvent[],
  options: GroupTideEventsByDayOptions = {}
): TideDayGroup[] {
  const now = options.now ?? new Date();
  const dayCount = options.dayCount ?? 7;
  if (options.timeZone) {
    return groupTideEventsByZonedDay(events, now, options.fromDay ?? now, dayCount, options.timeZone);
  }
  const fromDay = startOfLocalDay(options.fromDay ?? now);
  const windowEnd = new Date(fromDay);
  windowEnd.setDate(windowEnd.getDate() + dayCount);

  const filtered = events
    .filter((e) => {
      const t = e.time.getTime();
      return t >= fromDay.getTime() && t < windowEnd.getTime();
    })
    .sort((a, b) => a.time.getTime() - b.time.getTime());

  const byDay = new Map<string, TideEvent[]>();
  for (const e of filtered) {
    const key = startOfLocalDay(e.time).toDateString();
    const list = byDay.get(key) ?? [];
    list.push(e);
    byDay.set(key, list);
  }

  const groups: TideDayGroup[] = [];
  for (let i = 0; i < dayCount; i++) {
    const dayStart = new Date(fromDay);
    dayStart.setDate(dayStart.getDate() + i);
    const dayEvents = byDay.get(dayStart.toDateString());
    if (!dayEvents?.length) continue;
    groups.push({
      dayStart,
      heading: formatTideDayHeading(dayStart, now),
      events: dayEvents,
    });
  }

  return groups;
}

function groupTideEventsByZonedDay(
  events: TideEvent[],
  now: Date,
  from: Date,
  dayCount: number,
  timeZone: string
): TideDayGroup[] {
  const firstKey = getDateKeyInTimezone(from, timeZone);
  const keys = Array.from({ length: dayCount }, (_, i) => addDaysToDateKey(firstKey, i));
  const byDay = new Map<string, TideEvent[]>();
  for (const e of [...events].sort((a, b) => a.time.getTime() - b.time.getTime())) {
    const key = getDateKeyInTimezone(e.time, timeZone);
    if (!keys.includes(key)) continue;
    const list = byDay.get(key) ?? [];
    list.push(e);
    byDay.set(key, list);
  }
  const groups: TideDayGroup[] = [];
  for (const key of keys) {
    const dayEvents = byDay.get(key);
    if (!dayEvents?.length) continue;
    const dayStart = zonedMidnight(key, timeZone);
    groups.push({
      dayStart,
      heading: formatTideDayHeading(dayStart, now, timeZone),
      events: dayEvents,
    });
  }
  return groups;
}
