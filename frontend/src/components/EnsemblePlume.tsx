import { locale } from '$lib/i18n/language';
import { t } from '@lingui/core/macro';
import { Fragment, useState, type KeyboardEvent, type PointerEvent, type RefCallback } from 'react';
import { bisector, curveMonotoneX, extent, line as d3Line, scaleLinear, scaleSqrt, scaleTime, type ScaleTime } from 'd3';
import { CLIMATE_PERIOD, climateBaselineAt, type ClimateBaseline } from '$lib/weather/climateBaseline';
import {
  columnStats,
  meanSeries,
  memberColor,
  memberColorGradient,
  precipBlockAt,
  PRECIP_BLOCK_SECONDS,
  sixHourPrecip,
} from '$lib/weather/ensemblePlume';
import { addDaysToDateKey, getDateKeyInTimezone, getHourInTimezone, zonedMidnight, formatDecimal } from '$lib/weather/utils';
import css from './EnsemblePlume.module.css';

interface PlumeData {
  time: number[];
  temperature: (number | null)[][];
  precipitation?: (number | null)[][];
}

interface Props {
  data: PlumeData;
  /** IANA zone of the location; without it the browser zone is used. */
  timeZone?: string;
  /**
   * Highlighted day (YYYY-MM-DD), for instance the one tapped in the daily list. The crosshair
   * stays on its noon as long as nobody points at the chart.
   */
  dayKey?: string | null;
  /** Annual cycle of the 1991-2020 daily mean, drawn as a dashed orientation line */
  climate?: ClimateBaseline | null;
}

// Drawn like the classic ECMWF plume charts: dark stage, one coloured line per run,
// main run and mean on top, precipitation per six hours below
const TEMP_TOP = 10;
const TEMP_H = 200;
const PRECIP_GAP = 20;
const PRECIP_H = 90;
const AXIS_H = 24;
const PRECIP_TOP = TEMP_TOP + TEMP_H + PRECIP_GAP;
const PRECIP_BOTTOM = PRECIP_TOP + PRECIP_H;
const TOTAL_HEIGHT = PRECIP_BOTTOM + AXIS_H;
const MARGIN = { left: 30, right: 6 };
const MEMBER_GRADIENT = memberColorGradient();

const DAY_MS = 86_400_000;
const timeBisector = bisector((d: Date) => d);

/**
 * Everything the chart draws, for one width and range. It takes a moment, so it must not run
 * again while a finger moves the crosshair: `Stage` gets it finished.
 */
function layoutPlume(data: PlumeData, climate: ClimateBaseline | null, tz: string, width: number, rangeDays: number) {
  const allTimePoints = data.time.map((t) => new Date(t * 1000));
  const visibleCount = countWithin(allTimePoints, rangeDays);
  const timePoints = allTimePoints.slice(0, visibleCount);
  const members = data.temperature.map((m) => m.slice(0, visibleCount));

  // Normal daily mean 1991-2020 at each hour of the chart
  const climateSeries = climate
    ? timePoints.map((t) => climateBaselineAt(climate, getDateKeyInTimezone(t, tz), getHourInTimezone(t, tz)))
    : [];

  // Precipitation as six-hour sums per run, on the model's own steps
  const precip = sixHourPrecip(
    data.time.slice(0, visibleCount),
    (data.precipitation || []).map((m) => m.slice(0, visibleCount)),
  );

  const xScale = scaleTime()
    .domain(extent(timePoints) as [Date, Date])
    .range([MARGIN.left, Math.max(MARGIN.left + 1, width - MARGIN.right)]);

  const yExtent = extent([...members.flat(), ...climateSeries], (d) => d) as [number, number];
  const yScale = scaleLinear()
    .domain([yExtent[0] - 2, yExtent[1] + 2])
    .nice()
    .range([TEMP_TOP + TEMP_H, TEMP_TOP]);
  const [lo, hi] = yScale.domain();

  // Square-root scale: one run with 30 mm would otherwise press all others flat
  let wettest = 2;
  for (const run of precip.runs) for (const v of run) if (v != null && v > wettest) wettest = v;
  const precipScale = scaleSqrt().domain([0, wettest]).nice(2).range([PRECIP_BOTTOM, PRECIP_TOP + 6]);
  const precipTop = precipScale.domain()[1];

  const pxPerDay =
    timePoints.length > 1
      ? (width - MARGIN.left - MARGIN.right) /
        Math.max(1, (timePoints[timePoints.length - 1].getTime() - timePoints[0].getTime()) / DAY_MS)
      : width;

  return {
    width,
    time: data.time,
    timePoints,
    members,
    // Control run first: since IFS 50r1 (May 2026) it is the ECMWF main run, the former HRES
    controlRun: members[0] || [],
    ensembleMembers: members.slice(1),
    ensembleMean: meanSeries(members),
    climateSeries,
    precip,
    xScale,
    yScale,
    yTicks: yScale.ticks(5),
    showZero: lo < 0 && hi > 0,
    precipScale,
    precipTicks: [...[1, 5, 20, 50].filter((v) => v <= precipTop * 0.75), precipTop],
    pxPerDay,
    dayBoundaries: getDayBoundaries(timePoints, xScale, tz),
    hourMarks: pxPerDay >= 120 ? getHourMarks(timePoints, xScale, tz) : [],
  };
}

type Plume = ReturnType<typeof layoutPlume>;

function countWithin(times: Date[], days: number): number {
  if (times.length === 0) return 0;
  const end = times[0].getTime() + days * DAY_MS;
  const idx = times.findIndex((t) => t.getTime() > end);
  return idx === -1 ? times.length : idx;
}

function getDayBoundaries(times: Date[], xScale: ScaleTime<number, number>, tz: string): { date: Date; x: number }[] {
  const boundaries: { date: Date; x: number }[] = [];
  let lastDay = '';
  for (let i = 0; i < times.length; i++) {
    const day = getDateKeyInTimezone(times[i], tz);
    if (day !== lastDay) {
      // Later days start at their real local start, even between samples
      const date = i === 0 ? times[i] : zonedMidnight(day, tz);
      boundaries.push({ date, x: xScale(date) });
      lastDay = day;
    }
  }
  return boundaries;
}

/** Every six hours, without midnight */
function getHourMarks(times: Date[], xScale: ScaleTime<number, number>, tz: string): number[] {
  return times
    .filter((t) => {
      const hour = getHourInTimezone(t, tz);
      return hour % 6 === 0 && hour !== 0;
    })
    .map((t) => xScale(t));
}

function formatDay(d: Date, pxPerDay: number, tz: string): string {
  const weekday = d.toLocaleDateString(locale, { weekday: 'short', timeZone: tz });
  return pxPerDay >= 70
    ? `${weekday} ${d.toLocaleDateString(locale, { day: 'numeric', month: 'numeric', timeZone: tz })}`
    : t`${weekday} ${d.toLocaleDateString(locale, { day: 'numeric', timeZone: tz })}.`;
}

function formatNum(value: number, digits = 1): string {
  return formatDecimal(value, digits);
}

/** "13–19 Uhr" for the six-hour block around `center` (Unix seconds). */
function blockLabel(center: number, tz: string): string {
  const half = (PRECIP_BLOCK_SECONDS / 2) * 1000;
  const from = getHourInTimezone(new Date(center * 1000 - half), tz);
  const to = getHourInTimezone(new Date(center * 1000 + half), tz);
  return t`${from}–${to} Uhr`;
}

/** Marked day in the visible range: edges in px and its noon as index */
function markDay({ timePoints, xScale }: Plume, dayKey: string | null, tz: string) {
  if (!dayKey || timePoints.length < 2) return null;
  const dayStart = zonedMidnight(dayKey, tz).getTime();
  const first = timePoints[0].getTime();
  const last = timePoints[timePoints.length - 1].getTime();
  const from = Math.max(dayStart, first);
  const to = Math.min(zonedMidnight(addDaysToDateKey(dayKey, 1), tz).getTime(), last);
  if (to <= from) return null;
  const noon = new Date(Math.min(Math.max(dayStart + 12 * 3600_000, from), to));
  return { x1: xScale(from), x2: xScale(to), idx: timeBisector.center(timePoints, noon) };
}

/** All values under the crosshair */
function readingAt(plume: Plume, i: number | null, tz: string) {
  if (i === null || i >= plume.timePoints.length) return null;
  const t = plume.timePoints[i];
  const spread = columnStats(plume.members, i);
  const block = precipBlockAt(plume.precip, plume.time[i]);
  return {
    x: plume.xScale(t),
    label: t.toLocaleString(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: tz,
    }),
    control: plume.controlRun[i],
    mean: plume.ensembleMean[i],
    climate: plume.climateSeries[i] ?? null,
    lo: spread?.min,
    hi: spread?.max,
    precip: block >= 0 ? columnStats(plume.precip.runs, block) : null,
    precipRange: block >= 0 ? blockLabel(plume.precip.time[block], tz) : '',
  };
}

type Reading = NonNullable<ReturnType<typeof readingAt>>;

function spokenReading(active: Reading | null): string {
  if (!active) return t`Kein Zeitpunkt gewählt`;
  if (active.mean == null || active.lo == null || active.hi == null) return t`${active.label}: keine Werte`;
  const control = active.control != null ? t`Hauptlauf ${formatNum(active.control)} °C` : null;
  const climate = active.climate != null ? t`Klimamittel ${formatNum(active.climate)} °C` : null;
  const mean = t`Mittel ${formatNum(active.mean)} °C`;
    const spread = t`Spanne ${formatNum(active.lo)} bis ${formatNum(active.hi)} °C`;
    return `${active.label}: ${[control, mean, climate, spread].filter(Boolean).join(', ')}`;
}

/** Width of an element in whole pixels, rounded down: `clientWidth` (`useWidth`) rounds up and the chart would stick out. */
function useWholeWidth(): [ref: RefCallback<HTMLDivElement>, width: number] {
  const [width, setWidth] = useState(0);

  function ref(node: HTMLDivElement | null) {
    if (!node) return;
    const measure = () => setWidth(Math.floor(parseFloat(getComputedStyle(node).width) || 0));
    // At once, so the chart is there in the first frame and not only in the second
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }

  return [ref, width];
}

export function EnsemblePlume({ data, timeZone, dayKey = null, climate = null }: Props) {
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  // Width follows the container; the visible range is 7 days or everything
  const [box, width] = useWholeWidth();
  const [rangeChoice, setRangeChoice] = useState<number | null>(null);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  // Another day from outside takes over again
  const [seenDay, setSeenDay] = useState(dayKey);
  if (dayKey !== seenDay) {
    setSeenDay(dayKey);
    if (dayKey) {
      setActiveIdx(null);
      setRangeChoice(null);
    }
  }

  const count = data.time.length;
  const start = (data.time[0] ?? 0) * 1000;
  const totalDays = count > 1 ? Math.ceil((data.time[count - 1] * 1000 - start) / DAY_MS) : 0;
  const rangeOptions = totalDays > 7 ? [7, totalDays] : [];
  /** The marked day ends after the seven days that a phone shows at first */
  const dayIsLate = dayKey !== null && count > 0 && zonedMidnight(dayKey, tz).getTime() > start + 6 * DAY_MS;
  const rangeDays = rangeChoice ?? (width > 0 && width < 640 && !dayIsLate ? 7 : totalDays);
  const plume = layoutPlume(data, climate, tz, width, rangeDays);

  return (
    // Swiping belongs to the chart here, also just beside the drawing area: otherwise the place would change
    <div className={css.ep} data-swipe-ignore="">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        {rangeOptions.length > 1 && (
          <div className="ep-segment inline-flex rounded-full bg-gray-100 p-1 dark:bg-zinc-800" role="group" aria-label={t`Zeitraum`}>
            {rangeOptions.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={rangeDays === d}
                className={`min-h-11 rounded-full px-3 text-sm font-semibold tabular-nums transition-colors ${
                  rangeDays === d
                    ? 'ep-seg-active bg-white text-gray-900 shadow-sm dark:bg-zinc-600 dark:text-white'
                    : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-100'
                }`}
                onClick={() => {
                  setRangeChoice(d);
                  setActiveIdx(null);
                }}
              >
                {t`${d} Tage`}
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-gray-500 dark:text-gray-400">{t`${plume.members.length} Läufe`}</p>
      </div>

      {/* Dark stage in both themes, like the ECMWF plume charts */}
      <div className={`${css['ep-stage']} rounded-[1.1rem] p-2.5 sm:p-3`}>
        <Stage plume={plume} tz={tz} dayKey={dayKey} box={box} activeIdx={activeIdx} onPoint={setActiveIdx} />
        <Legend plume={plume} />
      </div>
    </div>
  );
}

interface StageProps {
  plume: Plume;
  tz: string;
  dayKey: string | null;
  /** Element the chart fills, measured above */
  box: RefCallback<HTMLDivElement>;
  /** Pointed at in the chart (mouse, touch and keyboard) */
  activeIdx: number | null;
  onPoint: (idx: number | null) => void;
}

function Stage({ plume, tz, dayKey, box, activeIdx, onPoint }: StageProps) {
  const last = plume.timePoints.length - 1;
  const marked = markDay(plume, dayKey, tz);
  // Pointing at the chart takes precedence, otherwise the highlighted day applies
  const shownIdx = activeIdx ?? marked?.idx ?? null;
  const active = readingAt(plume, shownIdx, tz);

  function onPointer(e: PointerEvent<HTMLElement>) {
    if (last < 0) return;
    const t = plume.xScale.invert(e.clientX - e.currentTarget.getBoundingClientRect().left);
    onPoint(Math.max(0, Math.min(last, timeBisector.center(plume.timePoints, t))));
  }

  function onKey(e: KeyboardEvent) {
    if (last < 0) return;
    const cur = shownIdx ?? 0;
    let next: number | null = cur;
    if (e.key === 'ArrowRight') next = Math.min(last, cur + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, cur - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else if (e.key === 'Escape') next = null;
    else return;
    e.preventDefault();
    onPoint(next);
  }

  return (
    <>
      {/* Readout of the crosshair position (instead of a floating tooltip) */}
      <div
        className={`${css['ep-readout']} mb-2 flex min-h-[3.25rem] flex-wrap items-center gap-x-4 gap-y-0.5 rounded-[0.8rem] px-3 py-1.5 text-xs`}
        aria-live="polite"
      >
        {active ? (
          <Readout active={active} />
        ) : (
          <span className={css['ep-ink-3']}>{t`Ins Diagramm tippen oder darüber ziehen, um die Werte eines Zeitpunkts zu sehen.`}</span>
        )}
      </div>

      <div ref={box} className="relative w-full" style={{ minHeight: TOTAL_HEIGHT }}>
        {plume.width > 0 && plume.members.length > 0 && last > 0 && (
          <div
            className={`${css['ep-plot']} relative outline-none`}
            style={{ touchAction: 'pan-y' }}
            role="slider"
            tabIndex={0}
            aria-label={t`Ensemble-Fahne, mit Pfeiltasten Zeitpunkt wählen`}
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={shownIdx ?? 0}
            aria-valuetext={spokenReading(active)}
            onPointerDown={onPointer}
            onPointerMove={onPointer}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') onPoint(null);
            }}
            onKeyDown={onKey}
          >
            <svg width={plume.width} height={TOTAL_HEIGHT} className="block select-none" aria-hidden="true">
              {marked && (
                <rect
                  x={marked.x1}
                  y={TEMP_TOP}
                  width={marked.x2 - marked.x1}
                  height={PRECIP_BOTTOM - TEMP_TOP}
                  className={css['ep-marked']}
                />
              )}

              <Lines plume={plume} tz={tz} />

              {/* Crosshair */}
              {active && (
                <>
                  <line x1={active.x} x2={active.x} y1={TEMP_TOP} y2={PRECIP_BOTTOM} className={css['ep-cross']} />
                  {active.mean != null && (
                    <circle cx={active.x} cy={plume.yScale(active.mean)} r="4" className={css['ep-cross-mean']} strokeWidth="2" />
                  )}
                  {active.control != null && (
                    <circle cx={active.x} cy={plume.yScale(active.control)} r="4.5" className={css['ep-cross-control']} strokeWidth="2" />
                  )}
                </>
              )}
            </svg>
          </div>
        )}
      </div>
    </>
  );
}

function Readout({ active }: { active: Reading }) {
  return (
    <>
      <span className={`${css['ep-ink']} w-full font-semibold`}>{active.label}</span>
      {active.control != null && (
        <span className={`${css['ep-ink']} inline-flex items-center gap-1.5 font-semibold tabular-nums`}>
          <span className={`${css['ep-sw']} ${css['ep-sw-control']}`} aria-hidden="true" />
          {t`Hauptlauf ${formatNum(active.control)} °C`}
        </span>
      )}
      {active.mean != null && (
        <span className={`${css['ep-ink']} inline-flex items-center gap-1.5 font-semibold tabular-nums`}>
          <span className={`${css['ep-sw']} ${css['ep-sw-mean']}`} aria-hidden="true" />
          {t`Mittel ${formatNum(active.mean)} °C`}
        </span>
      )}
      {active.climate != null && (
        <span className={`${css['ep-ink-2']} inline-flex items-center gap-1.5 tabular-nums`}>
          <span className={`${css['ep-sw']} ${css['ep-sw-climate']}`} aria-hidden="true" />
          {t`Klimamittel ${formatNum(active.climate)} °C`}
        </span>
      )}
      {active.lo != null && active.hi != null && (
        <span className={`${css['ep-ink-2']} tabular-nums`}>{t`Spanne ${formatNum(active.lo)} … ${formatNum(active.hi)} °C`}</span>
      )}
      {active.precip && (
        <span className={`${css['ep-ink-2']} tabular-nums`}>
          {t`Niederschlag ${active.precipRange}: Ø ${formatNum(active.precip.mean)} · max ${formatNum(active.precip.max)} mm`}
        </span>
      )}
    </>
  );
}

/** Grid, axes and all runs. Stands still while the crosshair moves over it. */
function Lines({ plume, tz }: { plume: Plume; tz: string }) {
  const { width, timePoints, xScale, yScale, precipScale, precip, pxPerDay, climateSeries } = plume;
  const right = width - MARGIN.right;
  const dayLabelStep = pxPerDay >= 46 ? 1 : pxPerDay >= 23 ? 2 : 3;

  const line = d3Line<number | null>()
    .defined((d) => d != null)
    .x((_, i) => xScale(timePoints[i]))
    .y((d) => yScale(d as number))
    .curve(curveMonotoneX);
  const controlPath = line(plume.controlRun) || '';
  const meanPath = line(plume.ensembleMean) || '';
  const climatePath = line(climateSeries) || '';

  return (
    <>
      {/* Horizontal grid + temperature axis */}
      {plume.yTicks.map((tick) => (
        <Fragment key={tick}>
          <line x1={MARGIN.left} x2={right} y1={yScale(tick)} y2={yScale(tick)} className={css['ep-grid']} strokeDasharray="2 4" />
          <text x={MARGIN.left - 6} y={yScale(tick)} dy="0.32em" textAnchor="end" fontSize="10" className={`${css['ep-axis']} tabular-nums`}>
            {tick}°
          </text>
        </Fragment>
      ))}

      {/* 6-hour marks when there is room */}
      {plume.hourMarks.map((x) => (
        <line key={x} x1={x} x2={x} y1={TEMP_TOP} y2={PRECIP_BOTTOM} className={css['ep-grid-faint']} strokeDasharray="2 4" />
      ))}

      {/* Day boundaries + labels */}
      {plume.dayBoundaries.map(({ date, x }, i) => (
        <Fragment key={date.getTime()}>
          {i > 0 && <line x1={x} x2={x} y1={TEMP_TOP} y2={PRECIP_BOTTOM + 4} className={css['ep-daysep']} strokeDasharray="3 3" />}
          {i % dayLabelStep === 0 && x < right - 24 && (
            <text x={x + 3} y={PRECIP_BOTTOM + 16} fontSize="10" fontWeight="600" className={css['ep-day']}>
              {formatDay(date, pxPerDay, tz)}
            </text>
          )}
        </Fragment>
      ))}

      {/* Freezing line */}
      {plume.showZero && (
        <line x1={MARGIN.left} x2={right} y1={yScale(0)} y2={yScale(0)} className={css['ep-zero']} strokeWidth="1" />
      )}

      {/* Ensemble members, one colour each */}
      {plume.ensembleMembers.map((member, m) => (
        <path key={m} d={line(member) || ''} fill="none" stroke={memberColor(m)} className={css['ep-member']} strokeWidth="1" />
      ))}

      {/* Normal 1991-2020, dashed */}
      {climateSeries.length > 0 && (
        <>
          <path d={climatePath} fill="none" className={css['ep-halo']} strokeWidth="4" />
          <path d={climatePath} fill="none" className={css['ep-climate']} strokeWidth="1.8" strokeDasharray="7 5" />
        </>
      )}

      {/* Mean and main run on top: both dark rings first, then the lines, main run last */}
      <path d={controlPath} fill="none" className={css['ep-halo']} strokeWidth="6" />
      <path d={meanPath} fill="none" className={css['ep-halo']} strokeWidth="5.5" />
      <path d={meanPath} fill="none" className={css['ep-mean']} strokeWidth="2.6" />
      <path d={controlPath} fill="none" className={css['ep-control']} strokeWidth="2.8" />

      {/* Precipitation per six hours */}
      {precip.time.length > 1 && (
        <PrecipLines precip={precip} xScale={xScale} precipScale={precipScale} ticks={plume.precipTicks} right={right} />
      )}
    </>
  );
}

type PrecipLinesProps = Pick<Plume, 'precip' | 'xScale' | 'precipScale'> & { ticks: number[]; right: number };

function PrecipLines({ precip, xScale, precipScale, ticks, right }: PrecipLinesProps) {
  const times = precip.time.map((t) => new Date(t * 1000));
  const line = d3Line<number | null>()
    .defined((d) => d != null)
    .x((_, i) => xScale(times[i]))
    .y((d) => precipScale(d as number))
    .curve(curveMonotoneX);
  const controlPath = line(precip.runs[0] || []) || '';
  const meanPath = line(meanSeries(precip.runs)) || '';

  return (
    <>
      <text x={MARGIN.left + 2} y={PRECIP_TOP - 5} fontSize="10" fontWeight="600" className={css['ep-panel-label']}>
        {t`Niederschlag in mm je 6 Std.`}
      </text>
      {ticks.map((tick) => (
        <Fragment key={tick}>
          <line
            x1={MARGIN.left}
            x2={right}
            y1={precipScale(tick)}
            y2={precipScale(tick)}
            className={css['ep-grid']}
            strokeDasharray="2 4"
          />
          <text
            x={MARGIN.left - 6}
            y={precipScale(tick)}
            dy="0.32em"
            textAnchor="end"
            fontSize="10"
            className={`${css['ep-axis']} tabular-nums`}
          >
            {formatNum(tick, 0)}
          </text>
        </Fragment>
      ))}
      <line x1={MARGIN.left} x2={right} y1={PRECIP_BOTTOM} y2={PRECIP_BOTTOM} className={css['ep-grid']} />
      {precip.runs.slice(1).map((run, m) => (
        <path key={m} d={line(run) || ''} fill="none" stroke={memberColor(m)} className={css['ep-member']} strokeWidth="0.9" />
      ))}
      <path d={controlPath} fill="none" className={css['ep-halo']} strokeWidth="5" />
      <path d={meanPath} fill="none" className={css['ep-halo']} strokeWidth="4.5" />
      <path d={meanPath} fill="none" className={css['ep-mean']} strokeWidth="2.2" />
      <path d={controlPath} fill="none" className={css['ep-control']} strokeWidth="2.4" />
    </>
  );
}

function Legend({ plume }: { plume: Plume }) {
  return (
    <div className={`${css['ep-ink-2']} mt-1 flex flex-wrap gap-x-4 gap-y-1.5 px-1 pb-0.5 text-xs`}>
      <span className="inline-flex items-center gap-1.5">
        <span className={`${css['ep-sw']} ${css['ep-sw-control']}`} aria-hidden="true" />
        {t`Hauptlauf`}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={`${css['ep-sw']} ${css['ep-sw-mean']}`} aria-hidden="true" />
        {t({ message: 'Mittel', context: 'mean of the runs' })}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={`${css['ep-sw']} ep-sw-members`} style={{ background: MEMBER_GRADIENT }} aria-hidden="true" />
        {t`Einzelläufe (${plume.ensembleMembers.length})`}
      </span>
      {plume.climateSeries.length > 0 && (
        <span className="inline-flex items-center gap-1.5">
          <span className={`${css['ep-sw']} ${css['ep-sw-climate']}`} aria-hidden="true" />
          {t`Klimamittel ${CLIMATE_PERIOD.label}`}
        </span>
      )}
      {plume.showZero && (
        <span className="inline-flex items-center gap-1.5">
          <span className={`${css['ep-sw']} ${css['ep-sw-zero']}`} aria-hidden="true" />
          0 °C
        </span>
      )}
    </div>
  );
}
