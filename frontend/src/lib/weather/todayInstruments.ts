import { curveMonotoneX, line as d3Line } from 'd3';
import { getUvLevel } from './levels';
import { getWindBaseTerm } from './utils';

// "Heute im Überblick" tiles: each shows one value as a small
// instrument. The message remains a sentence in everyday language, the instrument makes it visible.

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---- Wind ----

const WIND_NAMES = [
  'Nord', 'Nordnordost', 'Nordost', 'Ostnordost', 'Ost', 'Ostsüdost', 'Südost', 'Südsüdost',
  'Süd', 'Südsüdwest', 'Südwest', 'Westsüdwest', 'West', 'Westnordwest', 'Nordwest', 'Nordnordwest',
] as const;

/** Below this speed the wind has no reliable direction */
const CALM_KMH = 2;
/** From this much above the mean wind, gusts are a statement of their own */
const GUST_MARGIN_KMH = 10;

export interface WindInstrument {
  speed: number;
  /** Direction the wind comes from, in degrees; null when calm or not given */
  bearing: number | null;
  title: string;
  detail: string;
}

export function windInstrument(
  speed: number,
  direction: number | null,
  gusts: number | null,
): WindInstrument {
  const calm = speed < CALM_KMH;
  const bearing = calm || direction === null ? null : ((direction % 360) + 360) % 360;
  const parts: string[] = [];
  if (bearing !== null) parts.push(`aus ${WIND_NAMES[Math.round(bearing / 22.5) % 16]}`);
  if (gusts !== null && gusts >= speed + GUST_MARGIN_KMH) parts.push(`Böen ${Math.round(gusts)} km/h`);
  return {
    speed: Math.round(speed),
    bearing,
    title: capitalize(getWindBaseTerm(speed)),
    detail: parts.join(', '),
  };
}

// ---- UV ----

/** Lower bounds of the five levels (low, moderate, high, very high, extreme), plus the end of the scale */
const UV_STEPS = [0, 3, 6, 8, 11, 14] as const;

export interface UvInstrument {
  value: number;
  /** Position of the needle on the arc, 0 = left, 1 = right; every level is equally wide */
  needle: number;
  /** 0–4 */
  step: number;
  title: string;
  detail: string;
}

export function uvInstrument(uv: number): UvInstrument {
  const value = Math.max(0, uv);
  let step = 0;
  while (step < 4 && value >= UV_STEPS[step + 1]) step++;
  const within = clamp01((value - UV_STEPS[step]) / (UV_STEPS[step + 1] - UV_STEPS[step]));
  return {
    value: Math.round(value),
    needle: (step + within) / 5,
    step,
    title: capitalize(getUvLevel(value).label),
    detail: value >= 6 ? 'Sonnenschutz wichtig' : value >= 3 ? 'Mittags Sonnenschutz' : 'Kein Schutz nötig',
  };
}

// ---- Humidity ----

/** Dew point at the boundaries of the three zones fresh, pleasant, muggy */
const DEW_ZONES = [-10, 10, 16, 26] as const;
const MUGGY_DEW = 16;
const OPPRESSIVE_DEW = 20;
const PLEASANT_DEW = 10;
const DAMP_HUMIDITY = 80;
const DRY_HUMIDITY = 40;

export interface ComfortInstrument {
  humidity: number;
  /** Position of the mark, 0 = fresh, 1 = muggy; every zone is equally wide. null without a dew point. */
  marker: number | null;
  title: string;
  detail: string;
}

/**
 * How the air feels is decided by the dew point (how much water is really in the air),
 * not the percentage: 88 % at 4° is clammy, 88 % at 22° is oppressively muggy.
 */
export function comfortInstrument(humidity: number, dewPoint: number | null): ComfortInstrument {
  const rounded = Math.round(humidity);
  if (dewPoint === null) {
    const title = humidity >= DAMP_HUMIDITY ? 'Feuchte Luft' : humidity <= DRY_HUMIDITY ? 'Trockene Luft' : 'Angenehm';
    return { humidity: rounded, marker: null, title, detail: '' };
  }

  let zone = 0;
  while (zone < 2 && dewPoint >= DEW_ZONES[zone + 1]) zone++;
  const within = clamp01((dewPoint - DEW_ZONES[zone]) / (DEW_ZONES[zone + 1] - DEW_ZONES[zone]));

  let title: string;
  if (dewPoint >= OPPRESSIVE_DEW) title = 'Drückend schwül';
  else if (dewPoint >= MUGGY_DEW) title = 'Schwül';
  else if (dewPoint >= PLEASANT_DEW) title = 'Angenehm';
  else if (humidity >= DAMP_HUMIDITY) title = 'Kühl und klamm';
  else if (humidity <= DRY_HUMIDITY) title = 'Trockene Luft';
  else title = 'Frisch';

  return {
    humidity: rounded,
    marker: (zone + within) / 3,
    title,
    detail: `Taupunkt ${Math.round(dewPoint)}°`,
  };
}

// ---- Air pressure ----

/** Hours before and after now in the curve */
const PRESSURE_SPAN_H = 6;
const PRESSURE_CHANGE_HPA = 1.5;
const PRESSURE_STRONG_HPA = 4;
/** Flat pressure should look flat: the scale spans at least this many hPa */
const PRESSURE_MIN_RANGE = 4;

export const PRESSURE_BOX = { width: 132, height: 64, padX: 6, top: 8, bottom: 56 } as const;

export type PressureTrend = 'falling-fast' | 'falling' | 'steady' | 'rising' | 'rising-fast';

const PRESSURE_TEXT: Record<PressureTrend, { word: string; detail: string }> = {
  'falling-fast': { word: 'fällt stark', detail: 'Wetterumschwung möglich' },
  falling: { word: 'fällt', detail: 'Es wird wechselhafter' },
  steady: { word: 'stabil', detail: 'Wetterlage bleibt stabil' },
  rising: { word: 'steigt', detail: 'Es wird ruhiger' },
  'rising-fast': { word: 'steigt stark', detail: 'Es beruhigt sich deutlich' },
};

export interface PressureInstrument {
  value: number;
  trend: PressureTrend;
  title: string;
  detail: string;
  /** Course up to now and from now on as SVG paths in PRESSURE_BOX, empty without values */
  past: string;
  future: string;
  /** Point "now" */
  now: { x: number; y: number };
}

/**
 * Pressure now, trend and course. The trend looks ahead (now to +6 h), because
 * the tile should say what is coming. If the forecast is missing, the last hours count.
 */
export function pressureInstrument(
  hourly: ArrayLike<number> | null | undefined,
  nowIndex: number,
  current: number | null,
): PressureInstrument | null {
  const at = (i: number): number | null => {
    const v = hourly && i >= 0 && i < hourly.length ? hourly[i] : null;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const value = current ?? at(nowIndex);
  if (value === null) return null;

  const points: { offset: number; value: number }[] = [];
  for (let offset = -PRESSURE_SPAN_H; offset <= PRESSURE_SPAN_H; offset++) {
    const v = offset === 0 ? value : at(nowIndex + offset);
    if (v !== null) points.push({ offset, value: v });
  }

  const last = points[points.length - 1];
  const first = points[0];
  const change = last.offset > 0 ? last.value - value : value - first.value;
  const trend: PressureTrend =
    change <= -PRESSURE_STRONG_HPA
      ? 'falling-fast'
      : change <= -PRESSURE_CHANGE_HPA
        ? 'falling'
        : change >= PRESSURE_STRONG_HPA
          ? 'rising-fast'
          : change >= PRESSURE_CHANGE_HPA
            ? 'rising'
            : 'steady';

  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const range = Math.max(hi - lo, PRESSURE_MIN_RANGE);
  const mid = (hi + lo) / 2;
  const { width, padX, top, bottom } = PRESSURE_BOX;
  const x = (offset: number) =>
    padX + ((offset + PRESSURE_SPAN_H) / (2 * PRESSURE_SPAN_H)) * (width - 2 * padX);
  const y = (v: number) =>
    Math.round(((top + bottom) / 2 - ((v - mid) / range) * (bottom - top)) * 10) / 10;
  const path = (part: typeof points) =>
    part.length > 1
      ? (d3Line<(typeof points)[number]>()
          .x((p) => x(p.offset))
          .y((p) => y(p.value))
          .curve(curveMonotoneX)(part) ?? '')
      : '';

  return {
    value: Math.round(value),
    trend,
    title: `${Math.round(value)} hPa, ${PRESSURE_TEXT[trend].word}`,
    detail: PRESSURE_TEXT[trend].detail,
    past: path(points.filter((p) => p.offset <= 0)),
    future: path(points.filter((p) => p.offset >= 0)),
    now: { x: x(0), y: y(value) },
  };
}
