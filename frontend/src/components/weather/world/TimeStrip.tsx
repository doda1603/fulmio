import { t } from '@lingui/core/macro';
import { hourTime, percent } from '$lib/i18n/format';
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { buildHourlyCurve, CURVE_COLUMN, CURVE_HEIGHT, type HourlyCurve } from '$lib/weather/hourlyCurve';
import type { HourlyMiniTimelinePoint } from '$lib/weather/hourlyMiniTimeline';
import { formatPrecipAmount, spokenPrecip } from '$lib/weather/precipKind';
import { formatWeekdayShort, getHourInTimezone } from '$lib/weather/utils';
import type { ForecastSlotSelection } from '$lib/weather/virtualCurrent';
import { useStage, type WorldStage } from '$lib/weather/world/stage';
import { Icon } from '../../ui/Icon';
import { WeatherIcon } from '../WeatherIcon';
import css from './TimeStrip.module.css';

interface Props {
  points: HourlyMiniTimelinePoint[];
  timeZone: string;
  stage: WorldStage;
  selectedSlot: ForecastSlotSelection;
  onSlotSelect: (slot: ForecastSlotSelection) => void;
  /** Screen reader text of the selected hour */
  valueText: string;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
}

/** How fast the day runs during playback */
const HOURS_PER_SECOND = 1.7;
const DAY_HOURS = 24;
const DRAG_START_PX = 4;
/** Distance of the degree value above its point (line height 20 plus some air) */
const LABEL_LIFT = 30;
const PAGE = 6;

const rem = (px: number) => `${px / 16}rem`;

/** Column width in px; grows with the font size */
const columnOf = (track: HTMLElement | null, count: number) => (track && count ? track.offsetWidth / count : CURVE_COLUMN);

/**
 * Hour strip and time slider in one: the strip runs underneath a fixed lens, and the
 * landscape smoothly follows the position below it.
 */
export function TimeStrip({ points, timeZone, stage, selectedSlot, onSlotSelect, valueText, playing, onPlayingChange }: Props) {
  const curve = buildHourlyCurve(points);
  /** The row with the amounts only exists if something falls in one of the hours */
  const wet = points.some((p) => formatPrecipAmount(p.precipitation) !== null);

  const count = points.length;
  const last = Math.max(0, count - 1);
  const hourAt = (position: number) => Math.max(0, Math.min(last, Math.round(position)));
  const active = useStage(stage, (s) => hourAt(s.position));

  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);

  function goTo(position: number, smooth = true) {
    if (!scroller.current) return;
    const left = Math.max(0, Math.min(last, position)) * columnOf(track.current, count);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.current.scrollTo({ left, behavior: smooth && !calm ? 'smooth' : 'instant' });
  }

  const reported = useRef(0);
  function handleScroll() {
    if (!scroller.current) return;
    const position = Math.max(0, Math.min(last, scroller.current.scrollLeft / columnOf(track.current, count)));
    stage.update({ position });
    const hour = hourAt(position);
    if (hour === reported.current) return;
    reported.current = hour;
    const point = points[hour];
    // Apply immediately: if the selection only came back after the next frame, the strip would
    // already be further along, and the effect below would take it for a selection from outside
    flushSync(() => onSlotSelect(hour === 0 || !point ? null : { source: 'hourly', index: point.index }));
  }

  const drag = useMouseDrag(scroller, () => goTo(Math.round(stage.state.position)));

  // Bring a selection from outside (change of place, elapsed hour) into the strip
  const found = selectedSlot?.source === 'hourly' ? points.findIndex((p) => p.index === selectedSlot.index) : 0;
  const follow = useEffectEvent(() => {
    if (found === hourAt(stage.state.position) || playing || drag.dragging) return;
    reported.current = Math.max(0, found);
    goTo(Math.max(0, found), false);
    if (found < 0 && selectedSlot) onSlotSelect(null);
  });
  useLayoutEffect(() => {
    follow();
  }, [selectedSlot, found]);

  useLayoutEffect(() => () => stage.update({ position: 0 }), [stage]);

  // ---- Playback ----

  const finish = useEffectEvent(() => onPlayingChange(false));
  useEffect(() => {
    const el = scroller.current;
    if (!playing || !el) return;
    const step = columnOf(track.current, last + 1);
    let position = stage.state.position;
    // At the end of the strip the day starts over at now
    if (position > last - 2) {
      position = 0;
      el.scrollLeft = 0;
    }
    const end = Math.min(last, Math.round(position) + DAY_HOURS);
    let before = performance.now();
    let raf = requestAnimationFrame(run);
    function run(now: number) {
      position = Math.min(end, position + ((now - before) / 1000) * HOURS_PER_SECOND);
      before = now;
      el!.scrollLeft = position * step;
      if (position >= end) finish();
      else raf = requestAnimationFrame(run);
    }
    return () => cancelAnimationFrame(raf);
  }, [playing, last, stage]);

  function stop() {
    if (playing) onPlayingChange(false);
  }

  if (count <= 1) return null;

  return (
    <div className={`${css.ts} relative`}>
      {/* Lens: stays fixed, the hours run underneath */}
      <div className={css['ts-lens']} aria-hidden="true" />

      <div
        ref={scroller}
        onScroll={handleScroll}
        onPointerDown={(e) => {
          stop();
          drag.start(e);
        }}
        onWheel={stop}
        className={`${css['ts-scroller']} ${playing || drag.dragging ? css['ts-free'] : ''} ${drag.dragging ? css['ts-dragging'] : ''}`}
        role="group"
        aria-label={t`Stunden`}
      >
        <div className={css['ts-rail']}>
          <div className="relative flex w-max" ref={track} role="list">
            {points.map((point, i) => (
              <Hour
                key={point.index}
                point={point}
                timeZone={timeZone}
                active={i === active}
                midnight={i > 0 && getHourInTimezone(point.time, timeZone) === 0}
                top={(curve?.ys[i] ?? CURVE_HEIGHT / 2 + LABEL_LIFT) - LABEL_LIFT}
                wet={wet}
                eager={i < 8}
                onClick={() => {
                  // Letting go after dragging is not a tap
                  if (!drag.wasDragged()) goTo(i === active ? 0 : i);
                }}
              />
            ))}

            {curve && <Curve curve={curve} points={points} active={active} />}
          </div>
        </div>
      </div>

      {/* For keyboard and screen reader: the same way through the hours as a slider */}
      <input
        type="range"
        className={css['ts-range']}
        min="0"
        max={last}
        step="1"
        value={active}
        aria-label={t`Stunde wählen`}
        aria-valuetext={valueText}
        onKeyDown={stop}
        onChange={(e) => {
          goTo(Number(e.currentTarget.value), false);
          // Report right away, not only with the strip's event: otherwise React would set the slider
          // back to the old hour until then
          handleScroll();
        }}
      />

      {/* With a mouse: page through */}
      {[-1, 1].map((direction) => (
        <button
          key={direction}
          type="button"
          tabIndex={-1}
          onClick={() => {
            stop();
            goTo(active + direction * PAGE);
          }}
          disabled={direction < 0 ? active === 0 : active === last}
          aria-label={direction < 0 ? t`Frühere Stunden` : t`Spätere Stunden`}
          className={`${css['ts-arrow']} ${direction < 0 ? 'left-0' : 'right-0'}`}
        >
          <Icon name={direction < 0 ? 'caret-left' : 'caret-right'} className="h-5 w-5" />
        </button>
      ))}
    </div>
  );
}

interface HourProps {
  point: HourlyMiniTimelinePoint;
  timeZone: string;
  active: boolean;
  midnight: boolean;
  /** Top edge of the degree value in the curve zone */
  top: number;
  wet: boolean;
  eager: boolean;
  onClick: () => void;
}

function Hour({ point, timeZone, active, midnight, top, wet, eager, onClick }: HourProps) {
  const prob = Math.round(point.precipitationProbability);
  const label = point.isNow ? t`Jetzt` : hourTime(getHourInTimezone(point.time, timeZone));

  return (
    <div role="listitem" className={css['ts-column']}>
      {midnight && <span className="absolute inset-y-3 left-0 w-px bg-white/25" aria-hidden="true" />}
      <button
        type="button"
        tabIndex={-1}
        draggable={false}
        onClick={onClick}
        aria-current={active ? 'true' : undefined}
        aria-label={`${label}, ${t`${Math.round(point.temperature)} Grad`}${spokenPrecip(prob, point.precipitation)}`}
        className={`${css['ts-hour']} ${active ? css['ts-active'] : ''}`}
      >
        <span className={`h-4 text-xs leading-4 tabular-nums ${active || midnight ? 'font-bold text-white' : 'font-medium text-white/80'}`}>
          {midnight ? formatWeekdayShort(point.time, timeZone) : label}
        </span>
        <WeatherIcon icon={point.icon} surface="sky" eager={eager} className={`${css['ts-icon']} my-1 h-9 w-9`} />
        <span className="relative block w-full" style={{ height: rem(CURVE_HEIGHT) }}>
          <span
            className="absolute inset-x-0 text-base font-semibold leading-5 tabular-nums text-white transition-[top] duration-300"
            style={{ top: rem(top) }}
          >
            {`${Math.round(point.temperature)}°`}
          </span>
        </span>
        <span className={`mt-1 h-4 text-xs font-semibold leading-4 tabular-nums ${prob >= 50 ? 'text-sky-100' : 'text-sky-200/90'}`}>
          {prob >= 10 ? percent(prob) : ''}
        </span>
        {wet && (
          <span className="h-4 whitespace-nowrap text-xs font-medium leading-4 tabular-nums text-sky-100">
            {formatPrecipAmount(point.precipitation) ?? ''}
          </span>
        )}
      </button>
    </div>
  );
}

/** Temperature curve through all columns, with the rain bars below */
function Curve({ curve, points, active }: { curve: HourlyCurve; points: HourlyMiniTimelinePoint[]; active: number }) {
  const uid = useId();

  return (
    <svg
      className="pointer-events-none absolute left-0"
      viewBox={`0 0 ${curve.width} ${curve.height}`}
      style={{ top: rem(68), width: rem(curve.width), height: rem(curve.height) }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${uid}-temp`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={curve.width} y2="0">
          {curve.stops.map((stop, i) => (
            <stop key={i} offset={`${stop.offset}%`} stopColor={stop.color} />
          ))}
        </linearGradient>
        <linearGradient id={`${uid}-fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.3" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={`${uid}-mask`} maskUnits="userSpaceOnUse" x="0" y="0" width={curve.width} height={curve.height}>
          <rect width={curve.width} height={curve.height} fill={`url(#${uid}-fade)`} />
        </mask>
      </defs>
      <path d={curve.area} fill={`url(#${uid}-temp)`} mask={`url(#${uid}-mask)`} />
      <path
        d={curve.line}
        className={css['ts-line']}
        pathLength="1"
        fill="none"
        stroke={`url(#${uid}-temp)`}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d={curve.bars} fill="#7dd3fc" opacity="0.9" />
      {points.map((point, i) => (
        <circle
          key={point.index}
          cx={curve.xs[i]}
          cy={curve.ys[i]}
          r={i === active ? 6 : 2.5}
          fill={i === active ? '#fff' : curve.stops[i].color}
          className={css['ts-dot']}
        />
      ))}
    </svg>
  );
}

/** Dragging with the mouse; with a finger the strip scrolls by itself */
function useMouseDrag(scroller: { readonly current: HTMLElement | null }, onDrop: () => void) {
  const [dragging, setDragging] = useState(false);
  /** Until the click that follows letting go */
  const dragged = useRef(false);
  const drop = useEffectEvent(onDrop);
  /** Where the mouse was pressed and where the strip was at that moment */
  const [grip, setGrip] = useState<{ x: number; left: number } | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!grip || !el) return;
    const move = (e: PointerEvent) => {
      const dx = e.clientX - grip.x;
      if (!dragged.current && Math.abs(dx) < DRAG_START_PX) return;
      dragged.current = true;
      setDragging(true);
      el.scrollLeft = grip.left - dx;
    };
    const release = () => {
      setGrip(null);
      if (!dragged.current) return;
      setDragging(false);
      drop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
    };
  }, [grip, scroller]);

  function start(e: ReactPointerEvent) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !scroller.current) return;
    dragged.current = false;
    setGrip({ x: e.clientX, left: scroller.current.scrollLeft });
  }

  /** True once after dragging, then the next click counts again */
  function wasDragged(): boolean {
    const was = dragged.current;
    dragged.current = false;
    return was;
  }

  return { dragging, start, wasDragged };
}
