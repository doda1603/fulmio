import { t } from '@lingui/core/macro';
import { hourTime } from '../i18n/format';
import { locale } from '../i18n/language';
import { getDateKeyInTimezone, getHourInTimezone } from './utils';
import { formatHeight, type SnowLine } from './winter';

// "Schneefallgrenze" chart of the winter card: the line over 48 hours against the elevation of the place.
// Above it snow falls, below it rain; the strip at the bottom shows when anything falls at all.

export const LINE_CHART = {
  width: 320,
  height: 138,
  left: 50,
  right: 312,
  top: 10,
  bottom: 106,
  /** Strip for precipitation directly below the axis */
  wetY: 110,
  wetHeight: 4,
  labelY: 131,
} as const;

/** Labeled heights: four at most, the spacing is one of these */
const TICK_STEPS = [200, 500, 1000, 2000];
const MAX_TICKS = 4;
/** Room for "jetzt" at the start of the time axis */
const NOW_LABEL_WIDTH = 34;

export interface LineChart {
  line: string;
  /** Area above the line, snow falls there */
  snowArea: string;
  points: { x: number; y: number }[];
  yPlace: number;
  ticks: { y: number; label: string }[];
  hours: { x: number; label: string }[];
  /** Contiguous hours with precipitation */
  wet: { x: number; width: number }[];
  /** For screen readers */
  summary: string;
}

const round = (value: number) => Math.round(value * 10) / 10;

export function snowLineChart(line: SnowLine, timezone: string): LineChart {
  const { left, right, top, bottom } = LINE_CHART;
  const heights = [...line.points.map((p) => Math.max(0, p.height)), line.elevation];
  const low = Math.min(...heights);
  const high = Math.max(...heights);
  // Some headroom so that line and place do not stick to the edge; a flat line gets 400 m of height
  const pad = Math.max(60, (high - low) * 0.1, (400 - (high - low)) / 2);
  const min = Math.max(0, low - pad);
  const max = high + pad;

  const y = (meters: number) => round(bottom - ((Math.max(0, meters) - min) / (max - min)) * (bottom - top));
  const step = (right - left) / (line.points.length - 1);
  const x = (i: number) => round(left + i * step);

  const points = line.points.map((p, i) => ({ x: x(i), y: y(p.height) }));
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

  const gap = TICK_STEPS.find((s) => (max - min) / s <= MAX_TICKS) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const ticks: LineChart['ticks'] = [];
  for (let m = Math.ceil(min / gap) * gap; m <= max; m += gap) ticks.push({ y: y(m), label: formatHeight(m) });

  const hours: LineChart['hours'] = [{ x: left, label: t`jetzt` }];
  line.points.forEach((p, i) => {
    const hour = getHourInTimezone(p.time, timezone);
    if (hour % 12 !== 0 || x(i) - left < NOW_LABEL_WIDTH || right - x(i) < 12) return;
    // At midnight the new day is shown, that is shorter and clearer than "0 Uhr"
    const day = new Date(`${getDateKeyInTimezone(p.time, timezone)}T12:00:00Z`);
    const weekday = day.toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
    hours.push({ x: x(i), label: hour === 0 ? weekday : hourTime(12) });
  });

  const wet: LineChart['wet'] = [];
  line.points.forEach((p, i) => {
    if (!p.wet) return;
    const start = Math.max(left, x(i) - step / 2);
    const end = Math.min(right, x(i) + step / 2);
    const last = wet[wet.length - 1];
    if (last && start - (last.x + last.width) < 0.5) last.width = round(end - last.x);
    else wet.push({ x: round(start), width: round(end - start) });
  });

  return {
    line: path,
    snowArea: `${path} L${right} ${top} L${left} ${top} Z`,
    points,
    yPlace: y(line.elevation),
    ticks,
    hours,
    wet,
    summary: t`Schneefallgrenze jetzt ${formatHeight(line.now)}, ${line.trend}. Dein Ort liegt auf ${formatHeight(line.elevation, 10)}.`,
  };
}
