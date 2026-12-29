import { curveMonotoneX, line as d3Line } from 'd3';
import { getTemperatureHex } from './levels';

// Temperature curve of the hour strip and the hours per day. The dimensions are in px at
// 16px base font size; the strip converts them to rem so that everything grows with the font.

/** Width of one hour column */
export const CURVE_COLUMN = 64;
/** Height of the curve zone: space for the degree number at the top, the rain bars at the bottom */
export const CURVE_HEIGHT = 86;
/** The warmest hour is at CURVE_TOP, the coldest at CURVE_BOTTOM */
const CURVE_TOP = 30;
const CURVE_BOTTOM = 66;
/** Flat days should look flat: the scale spans at least this many degrees */
const MIN_SPAN = 4;
/** Width of a rain bar as a share of the column */
const BAR_SHARE = 22 / 64;
const BAR_MAX = 14;
const BAR_MIN = 3;
/** Rain amount per hour from which a bar is full */
const BAR_FULL_MM = 2;
const WET_MM = 0.1;

export interface HourlyCurvePoint {
  temperature: number;
  precipitation: number;
}

export interface HourlyCurve {
  width: number;
  height: number;
  /** Column center per hour */
  xs: number[];
  /** Height of the temperature per hour, smaller is warmer */
  ys: number[];
  /** Curve from edge to edge */
  line: string;
  /** Area under the curve down to the baseline */
  area: string;
  /** Rain bars on the baseline, empty without rain */
  bars: string;
  /** Color per hour for the gradient along the curve */
  stops: { offset: number; color: string }[];
}

const round = (v: number) => Math.round(v * 10) / 10;

export function buildHourlyCurve(
  points: readonly HourlyCurvePoint[],
  /** Narrower in the expanded day, so that all 24 hours fit side by side on a computer */
  column = CURVE_COLUMN,
): HourlyCurve | null {
  if (points.length < 2) return null;

  const width = points.length * column;
  const temps = points.map((p) => p.temperature);
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const span = Math.max(hi - lo, MIN_SPAN);
  const mid = (hi + lo) / 2;
  const yMid = (CURVE_TOP + CURVE_BOTTOM) / 2;
  const amplitude = CURVE_BOTTOM - CURVE_TOP;

  const xs = points.map((_, i) => i * column + column / 2);
  const ys = temps.map((t) => round(yMid - ((t - mid) / span) * amplitude));

  // Continue to the edges so that the area does not start in the middle of a column
  const path: [number, number][] = [
    [0, ys[0]],
    ...xs.map((x, i): [number, number] => [x, ys[i]]),
    [width, ys[ys.length - 1]],
  ];
  const line = d3Line().curve(curveMonotoneX)(path) ?? '';

  const barWidth = round(column * BAR_SHARE);
  const bars = points
    .map((p, i) => {
      if (!(p.precipitation >= WET_MM)) return '';
      const h = round(Math.max(BAR_MIN, Math.min(1, p.precipitation / BAR_FULL_MM) * BAR_MAX));
      const x = round(xs[i] - barWidth / 2);
      const r = Math.min(3, h);
      // Rounded at the top, flush on the baseline at the bottom
      return `M${x} ${CURVE_HEIGHT}V${round(CURVE_HEIGHT - h + r)}q0 ${-r} ${r} ${-r}h${round(barWidth - 2 * r)}q${r} 0 ${r} ${r}V${CURVE_HEIGHT}Z`;
    })
    .join('');

  return {
    width,
    height: CURVE_HEIGHT,
    xs,
    ys,
    line,
    area: line ? `${line}L${width} ${CURVE_HEIGHT}L0 ${CURVE_HEIGHT}Z` : '',
    bars,
    stops: points.map((p, i) => ({
      offset: round((xs[i] / width) * 100),
      color: getTemperatureHex(p.temperature),
    })),
  };
}
