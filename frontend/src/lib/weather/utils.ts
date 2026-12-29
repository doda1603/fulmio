export function formatTemperature(temp: number | null | undefined, decimals: number = 1): string {
  if (temp == null || Number.isNaN(temp) || !Number.isFinite(temp)) {
    return '–';
  }
  if (decimals <= 0) {
    return Math.round(temp).toString();
  }
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(temp * factor) / factor;
  const intPart = Math.round(rounded);
  if (Math.abs(rounded - intPart) < 1e-6) {
    return intPart.toString();
  }
  return formatDecimal(rounded, decimals);
}

/** Number with a German comma and a fixed number of decimals, e.g. 5,6 or 1015,9 */
export function formatDecimal(value: number, decimals: number = 1): string {
  return value.toLocaleString('de-DE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: false,
  });
}

/** Visibility: "400 m", "4,2 km", from 10 km without a decimal */
export function formatVisibility(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${formatDecimal(meters / 1000, meters < 10_000 ? 1 : 0)} km`;
}

export function formatTime(date: Date, timezone?: string): string {
  const options: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit'
  };

  if (timezone) {
    options.timeZone = timezone;
  }

  return date.toLocaleTimeString('de-DE', options);
}

export function formatDate(date: Date, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  };
  if (timeZone) {
    options.timeZone = timeZone;
  }
  return date.toLocaleDateString('de-DE', options);
}

const dateKeyFormatters = new Map<string, Intl.DateTimeFormat>();
const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** Calendar date YYYY-MM-DD in a specific IANA timezone. */
export function getDateKeyInTimezone(date: Date, timezone: string): string {
  let fmt = dateKeyFormatters.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateKeyFormatters.set(timezone, fmt);
  }
  return fmt.format(date);
}

/** Calendar arithmetic on YYYY-MM-DD keys (no timezone involved). */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** UTC offset of `timezone` at `date` in milliseconds (local = utc + offset). */
export function getTimezoneOffsetMs(date: Date, timezone: string): number {
  let fmt = offsetFormatters.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    offsetFormatters.set(timezone, fmt);
  }
  const parts: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour === 24 ? 0 : parts.hour,
    parts.minute,
    parts.second,
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Real instant at which `dateKey` begins in `timezone` (DST-safe). Normally
 * local midnight. If midnight is skipped, the day starts with the first
 * existing instant (usually 01:00), e.g. America/Santiago in September.
 */
export function zonedMidnight(dateKey: string, timezone: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let t = wall - getTimezoneOffsetMs(new Date(wall), timezone);
  // Second pass: offset at the guessed instant may differ (DST between wall and t).
  t = wall - getTimezoneOffsetMs(new Date(t), timezone);
  if (getDateKeyInTimezone(new Date(t), timezone) === dateKey) return new Date(t);

  // Midnight falls into a DST gap, so t is still on the previous day. The day
  // starts at the change: search (t, wall - offset before the change] by minute.
  let lo = t;
  let hi = wall - getTimezoneOffsetMs(new Date(t), timezone);
  if (getDateKeyInTimezone(new Date(hi), timezone) !== dateKey) return new Date(t);
  while (hi - lo > 60_000) {
    const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
    if (getDateKeyInTimezone(new Date(mid), timezone) === dateKey) hi = mid;
    else lo = mid;
  }
  return new Date(hi);
}

/**
 * Daily axis for an Open-Meteo response. The API uses one fixed UTC offset for
 * the whole response, so `start + i*86400` drifts after a DST change. The
 * calendar date comes from the first entry; day i is that date + i, anchored
 * at the real start of that day in `timezone` (see `zonedMidnight`).
 */
export function buildDailyDates(
  startUnixSeconds: number,
  utcOffsetSeconds: number,
  count: number,
  timezone: string,
): { time: Date[]; dateKey: string[] } {
  const startKey = new Date((startUnixSeconds + utcOffsetSeconds) * 1000)
    .toISOString()
    .slice(0, 10);
  const dateKey: string[] = [];
  const time: Date[] = [];
  for (let i = 0; i < count; i++) {
    const key = addDaysToDateKey(startKey, i);
    dateKey.push(key);
    time.push(zonedMidnight(key, timezone));
  }
  return { time, dateKey };
}

type DailyAxis = { daily?: { time?: Date[]; dateKey?: string[] }; location?: { timezone?: string } };

/** YYYY-MM-DD of daily entry `index` (falls back to the timestamp for old data). */
export function getDailyDateKey(data: DailyAxis, index: number): string | null {
  const key = data.daily?.dateKey?.[index];
  if (key) return key;
  const t = data.daily?.time?.[index];
  if (!t) return null;
  const tz = data.location?.timezone;
  return tz ? getDateKeyInTimezone(t, tz) : getDateKeyInTimezone(t, 'UTC');
}

/** Index of the daily entry for `dateKey`, or -1. */
export function findDailyIndexByDateKey(data: DailyAxis, dateKey: string): number {
  const len = data.daily?.time?.length ?? 0;
  for (let i = 0; i < len; i++) {
    if (getDailyDateKey(data, i) === dateKey) return i;
  }
  return -1;
}

/**
 * Local day bounds of daily entry `index`: `start` is the start of the day
 * (`zonedMidnight`), `end` the last millisecond before the next day starts
 * (23/24/25 h long).
 */
export function getDailyDayRange(
  data: DailyAxis,
  index: number,
): { start: Date; end: Date } | null {
  const key = getDailyDateKey(data, index);
  if (!key) return null;
  const tz = data.location?.timezone || 'UTC';
  const start = zonedMidnight(key, tz);
  const next = zonedMidnight(addDaysToDateKey(key, 1), tz);
  return { start, end: new Date(next.getTime() - 1) };
}

/** "Heute" / "Morgen" for date keys relative to today's key, otherwise null. */
export function getRelativeDayLabel(dateKey: string, todayKey: string): 'Heute' | 'Morgen' | null {
  if (dateKey === todayKey) return 'Heute';
  if (dateKey === addDaysToDateKey(todayKey, 1)) return 'Morgen';
  return null;
}

/** Short weekday ("Mo.") of `date` in `timeZone`. */
export function formatWeekdayShort(date: Date, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = { weekday: 'short' };
  if (timeZone) options.timeZone = timeZone;
  return date.toLocaleDateString('de-DE', options);
}

/**
 * Unified "now" slot: index of the last entry with `time <= now`
 * (15:40 → 15:00). Before the first entry 0, empty series -1.
 */
export function getCurrentSlotIndex(
  times: ArrayLike<Date> | null | undefined,
  now: Date = new Date(),
): number {
  if (!times || times.length === 0) return -1;
  const t = now.getTime();
  let lo = 0;
  let hi = times.length - 1;
  if (times[0].getTime() > t) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid].getTime() <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Finite number or null. The Open-Meteo SDK marks missing values as NaN in
 * its Float32Arrays, which `?? null` and `!= null` let through.
 */
export function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Forecast temperature of a slot or hour. Only the current one ("jetzt") may
 * fall back to the measured current temperature, all others stay null.
 */
export function slotTemperature(
  forecast: unknown,
  current: unknown,
  isNow: boolean,
): number | null {
  return finiteOrNull(forecast) ?? (isNow ? finiteOrNull(current) : null);
}

/** Hour of day (0–23) in a specific IANA timezone. */
export function getHourInTimezone(date: Date, timezone: string): number {
  const hour = parseInt(
    new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone: timezone,
    }).format(date),
    10,
  );
  return hour === 24 ? 0 : hour;
}

export function getWindDirection(degrees: number): string {
  const directions = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const index = Math.round(degrees / 22.5) % 16;
  return directions[index];
}

export function getTemperatureColorClass(temp?: number | null): string {
  if (temp == null || Number.isNaN(temp)) {
    return 'text-gray-800 dark:text-gray-100';
  }
  const t = temp;

  if (t <= -15) return 'text-sky-400 dark:text-sky-100';
  if (t <= -5) return 'text-sky-500 dark:text-sky-200';
  if (t <= 0) return 'text-cyan-500 dark:text-cyan-200';
  if (t <= 5) return 'text-emerald-500 dark:text-emerald-200';
  if (t <= 10) return 'text-emerald-600 dark:text-emerald-300';
  if (t <= 15) return 'text-lime-600 dark:text-lime-300';
  if (t <= 20) return 'text-yellow-600 dark:text-yellow-300';
  if (t <= 25) return 'text-amber-600 dark:text-amber-300';
  if (t <= 30) return 'text-orange-600 dark:text-orange-400';
  if (t <= 35) return 'text-red-600 dark:text-red-400';
  return 'text-red-700 dark:text-red-500';
}

export function isAssetIcon(icon: string): boolean {
  return icon.endsWith('.png') || icon.endsWith('.svg') || icon.startsWith('/');
}

// Map weather emojis, which some calculation paths still deliver, to the icon set
const WEATHER_EMOJI_ASSETS: Record<string, string> = {
  '☀️': 'sunny',
  '☀': 'sunny',
  '🌙': 'night_clearsky',
  '⛅': 'day_sunny_cloud',
  '🌤️': 'day_sunny_cloud',
  '🌥️': 'day_cloud',
  '🌙⛅': 'night_halfcloud',
  '☁️': 'day_cloud',
  '☁': 'day_cloud',
  '🌧️': 'rain',
  '🌦️': 'day_sunny_rain',
  '🌨️': 'day_snow',
  '❄️': 'day_snow',
  '🧊': 'day_sleet',
  '⛈️': 'thunder',
  '🌩️': 'thunder',
  '⚡': 'thunder',
  '🌫️': 'nebel',
};

/**
 * Color set of a weather icon: `card` for light cards, `sky` for sky and dark
 * areas (white clouds, light wind). Both are under the same file names.
 */
export type WeatherIconSurface = 'card' | 'sky';

/** Image path for a weather icon: paths stay, emojis become the matching SVG */
export function weatherIconSrc(
  icon: string | null | undefined,
  surface: WeatherIconSurface = 'card',
): string {
  const path =
    icon && isAssetIcon(icon)
      ? icon
      : `/weathericons/${(icon && WEATHER_EMOJI_ASSETS[icon.trim()]) || 'day_cloud'}.svg`;
  return surface === 'sky' && path.startsWith('/weathericons/') && !path.startsWith('/weathericons/sky/')
    ? `/weathericons/sky/${path.slice('/weathericons/'.length)}`
    : path;
}

export function getWindBaseTerm(speed: number): string {
  if (speed >= 103) return 'Orkanartiger Sturm';
  if (speed >= 89) return 'Schwerer Sturm';
  if (speed >= 75) return 'Heftiger Sturm';
  if (speed >= 62) return 'Sturm';
  if (speed >= 50) return 'Starker Wind';
  if (speed >= 39) return 'Frischer Wind';
  if (speed >= 29) return 'Mäßiger Wind';
  if (speed >= 21) return 'Spürbarer Wind';
  if (speed >= 11) return 'Leichter Wind';
  if (speed >= 5) return 'Leichte Brise';
  if (speed >= 2) return 'Sehr leichte Brise';
  return 'fast windstill';
}

export function getWindPhrase(windSpeed?: number | null, windGusts?: number | null): string {
  const speed = Math.max(0, Math.round(windSpeed ?? 0));
  const gust = Math.max(speed, Math.round(windGusts ?? 0));

  if (speed <= 1 && gust <= 3) {
    return 'windstill';
  }

  if (gust >= 118) {
    return `Orkanböen (bis ${gust} km/h)`;
  }
  if (gust >= 90) {
    return `Sturmböen (bis ${gust} km/h)`;
  }

  const base = getWindBaseTerm(speed);
  const delta = gust - speed;

  if (speed <= 4) {
    if (gust >= 35) {
      return `fast windstill, Böen bis ${gust} km/h`;
    }
    if (gust >= 20) {
      return `fast windstill, spürbare Böen bis ${gust} km/h`;
    }
    if (gust >= 12) {
      return 'fast windstill mit leichten Böen';
    }
    return base;
  }

  let gustDescriptor = '';
  if (gust >= 75 || delta >= 30) {
    gustDescriptor = `mit schweren Böen bis ${gust} km/h`;
  } else if (gust >= 60 || delta >= 22) {
    gustDescriptor = `mit starken Böen bis ${gust} km/h`;
  } else if (gust >= 45 || delta >= 15) {
    gustDescriptor = `mit spürbaren Böen bis ${gust} km/h`;
  } else if (gust >= 32 || delta >= 8) {
    gustDescriptor = `mit Böen bis ${gust} km/h`;
  } else if (gust >= 24 || delta >= 5) {
    gustDescriptor = 'mit leichten Böen';
  }

  if (!gustDescriptor) {
    return base;
  }

  if (base === 'fast windstill') {
    if (gustDescriptor.startsWith('mit ')) {
      return `fast windstill, ${gustDescriptor.slice(4)}`;
    }
    return `fast windstill, ${gustDescriptor}`;
  }

  return `${base} ${gustDescriptor}`;
}

export function buildTodayTimePhraseFromSegments(segments: Set<string>): string {
  const order = ['nachts', 'morgens', 'mittags', 'nachmittags', 'abends'] as const;
  const label: Record<string, string> = {
    nachts: 'nachts',
    morgens: 'morgens',
    mittags: 'mittags',
    nachmittags: 'nachmittags',
    abends: 'abends',
  };

  const present = order.filter((s) => segments.has(s));
  if (present.length === 0) {
    return '';
  }
  if (present.length >= 4) {
    return 'heute den ganzen Tag';
  }

  type Range = { start: string; end: string };
  const ranges: Range[] = [];
  let currentRange: Range | null = null;
  for (let i = 0; i < order.length; i++) {
    const seg = order[i];
    if (!segments.has(seg)) {
      if (currentRange) {
        ranges.push(currentRange);
        currentRange = null;
      }
      continue;
    }
    if (!currentRange) {
      currentRange = { start: seg, end: seg };
    } else {
      currentRange.end = seg;
    }
  }
  if (currentRange) {
    ranges.push(currentRange);
  }

  const rangeToText = (r: Range, withVon: boolean): string => {
    if (r.start === r.end) {
      return label[r.start];
    }
    if (withVon) {
      return `von ${label[r.start]} bis ${label[r.end]}`;
    }
    return `${label[r.start]} bis ${label[r.end]}`;
  };

  if (ranges.length === 1) {
    const r = ranges[0];
    if (r.start === r.end) {
      return `heute ${label[r.start]}`;
    }
    return `heute von ${label[r.start]} bis ${label[r.end]}`;
  }

  if (ranges.length === 2) {
    const first = ranges[0];
    const second = ranges[1];
    const firstText = first.start === first.end ? label[first.start] : rangeToText(first, true);
    const secondText = second.start === second.end ? label[second.start] : rangeToText(second, true);
    return `heute ${firstText} und dann wieder ${secondText}`;
  }

  return 'heute';
}

/** Index of the hourly time series entry closest to `target`. */
export function getNearestHourlyIndex(
  target: Date,
  weatherData: { hourly?: { time?: Date[] } },
): number {
  const times = weatherData.hourly?.time;
  if (!times?.length) return -1;
  let best = -1;
  let bestDiff = Number.POSITIVE_INFINITY;
  const t = target.getTime();
  for (let i = 0; i < times.length; i++) {
    const d = Math.abs(times[i].getTime() - t);
    if (d < bestDiff) {
      bestDiff = d;
      best = i;
    }
  }
  return best;
}
