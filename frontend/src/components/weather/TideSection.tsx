import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { percent } from '$lib/i18n/format';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { IconName } from '$lib/icons/glyphs';
import {
  fetchMarineTides,
  formatTideClockTime,
  formatTideTime,
  getCurrentTidePhase,
  groupTideEventsByDay,
  interpolateSeaLevelAt,
  shouldAttemptTideFetch,
  tidePhaseLabel,
  tideTypeLabel,
  type MarineTideData,
  type TideEvent,
} from '$lib/marineService';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { playIn, slide, usePresence } from '$lib/react/transitions';
import { formatDecimal } from '$lib/weather/utils';
import type { WeatherData } from '$lib/weatherService';
import { Icon } from '../ui/Icon';
import styles from './TideSection.module.css';

interface Props {
  weatherData: WeatherData;
}

/** Curve of the next 72 hours in percent of the drawing area */
interface ChartModel {
  pathD: string;
  t0: number;
  t1: number;
  span: number;
  minH: number;
  range: number;
  nowMarker: { x: number; y: number; heightM: number };
  axisEnd: string;
}

/** Point in the curve that someone is reading off */
interface TideScrub {
  time: Date;
  heightM: number;
  x: number;
  y: number;
  /** still so close to the current time that "Jetzt" is shown */
  isNow: boolean;
}

const WINDOW_MS = 72 * 60 * 60 * 1000;
const STEP_MS = 60 * 60 * 1000;
const NOW_LABEL_MS = 3 * 60 * 1000;

const slideModule = slide(200);

const eventKey = (event: TideEvent) => `${event.time.getTime()}${event.type}`;
const eventIcon = (type: TideEvent['type']): IconName => (type === 'high' ? 'arrow-up' : 'arrow-down');
const signed = (heightM: number) => `${heightM >= 0 ? '+' : ''}${formatDecimal(heightM, 2)}`;

const yOf = (heightM: number, minH: number, range: number) => 100 - ((heightM - minH) / range) * 80 - 10;

function buildChart(data: MarineTideData, now: number, timeZone: string | undefined): ChartModel | null {
  if (data.times.length === 0) return null;
  const heightNow = interpolateSeaLevelAt(data.times, data.heightsM, new Date(now));
  if (heightNow == null || !Number.isFinite(heightNow)) return null;

  const ahead = data.times
    .map((time, i) => ({ t: time.getTime(), h: data.heightsM[i] }))
    .filter((p) => Number.isFinite(p.h) && p.t > now + 60_000 && p.t <= now + WINDOW_MS);
  const series = [{ t: now, h: heightNow }, ...ahead];
  if (series.length < 2) return null;

  const minH = Math.min(...series.map((p) => p.h));
  const range = Math.max(...series.map((p) => p.h)) - minH || 0.5;
  const t1 = series[series.length - 1].t;
  const span = t1 - now || 1;

  const pathD = series
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(((p.t - now) / span) * 100).toFixed(2)} ${yOf(p.h, minH, range).toFixed(2)}`)
    .join(' ');

  return {
    pathD,
    t0: now,
    t1,
    span,
    minH,
    range,
    nowMarker: { x: 0, y: yOf(heightNow, minH, range), heightM: heightNow },
    axisEnd: new Date(t1).toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone }),
  };
}

function scrubAt(model: ChartModel, data: MarineTideData, ratio: number): TideScrub {
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const time = new Date(model.t0 + clampedRatio * model.span);
  const interpolated = interpolateSeaLevelAt(data.times, data.heightsM, time);
  const heightM = interpolated != null && Number.isFinite(interpolated) ? interpolated : model.nowMarker.heightM;
  return {
    time,
    heightM,
    x: clampedRatio * 100,
    y: yOf(heightM, model.minH, model.range),
    isNow: Math.abs(time.getTime() - Date.now()) < NOW_LABEL_MS,
  };
}

export function TideSection({ weatherData }: Props) {
  const lat = weatherData.location.latitude;
  const lon = weatherData.location.longitude;
  const placeKey = `${lat},${lon}`;
  /** Show tide times in the place's time zone, not the browser's. */
  const timeZone = weatherData.location.timezone || undefined;
  const mayHaveTides = shouldAttemptTideFetch(lat, lon);

  // The answer carries its place and the time from which the curve runs. Without data it stays empty.
  const [answer, setAnswer] = useState<{ key: string; at: number; data: MarineTideData | null } | null>(null);
  const loading = mayHaveTides && answer?.key !== placeKey;
  const tides = !loading && answer?.data ? { data: answer.data, at: answer.at } : null;

  useEffect(() => {
    if (!mayHaveTides) return;
    const controller = new AbortController();
    const receive = (data: MarineTideData | null) => {
      if (!controller.signal.aborted) setAnswer({ key: placeKey, at: Date.now(), data });
    };
    fetchMarineTides(lat, lon, controller.signal).then(
      (data) => receive(data.available ? data : null),
      () => receive(null),
    );
    return () => controller.abort();
  }, [mayHaveTides, placeKey, lat, lon]);

  /** Module only on a coast with real data – not on a lake, not on error/empty. */
  const showModule = mayHaveTides && (loading || tides !== null);
  const [mounted, presence] = usePresence(showModule, slideModule);

  // It also slides in when the section around it opens, which `usePresence` leaves alone
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => (box.current ? playIn(box.current, slideModule) : undefined), []);

  if (!mounted) return null;
  return (
    <div
      className="pt-4"
      ref={(node) => {
        box.current = node;
        presence(node);
      }}
    >
      <StillWhenClosed open={showModule}>
        <p className="mb-4 text-xs text-gray-500 dark:text-gray-400">
          {t`Aus einem Modell berechnet, nur zur Orientierung und nicht für die Navigation.`}
        </p>
        {loading && (
          <p className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 py-4" role="status">
            <span
              className="h-4 w-4 rounded-full border-2 border-gray-300 border-t-transparent animate-spin dark:border-zinc-600 dark:border-t-transparent"
              aria-hidden="true"
            />
            {t`Gezeitendaten werden geladen…`}
          </p>
        )}
        {tides && <Tides key={placeKey} data={tides.data} at={tides.at} timeZone={timeZone} />}
      </StillWhenClosed>
    </div>
  );
}

interface TidesProps {
  data: MarineTideData;
  /** Time at which the data arrived: "Jetzt" for curve and list */
  at: number;
  timeZone: string | undefined;
}

function Tides({ data, at, timeZone }: TidesProps) {
  const model = buildChart(data, at, timeZone);
  return (
    <>
      {data.proxy && (
        <p className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-900/20 rounded-xl px-3 py-2 mb-4 leading-relaxed">
          {t`Im Fjord keine eigenen Modellzellen – Kurve vom nächsten Meerespunkt ca. ${formatDecimal(data.proxy.distanceKm, 0)} km entfernt (Näherung).`}
        </p>
      )}
      {model && <TideChart model={model} data={data} at={at} timeZone={timeZone} />}
      <TideList data={data} at={at} timeZone={timeZone} />
      <p className="text-xs text-gray-400 dark:text-gray-500 mt-4 leading-relaxed">
        {t`Daten: Open-Meteo Marine (MeteoFrance SMOC, ~8 km). In Buchten und Fjorden können Abweichungen groß sein. Kein Ersatz für amtliche Gezeitentafeln.`}
      </p>
    </>
  );
}

function TideChart({ model, data, at, timeZone }: TidesProps & { model: ChartModel }) {
  const gradientId = useId();
  const [scrub, setScrub] = useState<TideScrub | null>(null);
  const scrubbing = useRef(false);

  function updateScrub(block: HTMLElement, clientX: number) {
    const rect = block.getBoundingClientRect();
    if (rect.width <= 0) return;
    setScrub(scrubAt(model, data, (clientX - rect.left) / rect.width));
  }

  function onPointerDown(e: PointerEvent<HTMLElement>) {
    scrubbing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateScrub(e.currentTarget, e.clientX);
  }

  function onPointerMove(e: PointerEvent<HTMLElement>) {
    if (e.pointerType === 'mouse' || scrubbing.current) updateScrub(e.currentTarget, e.clientX);
  }

  function onPointerUp(e: PointerEvent<HTMLElement>) {
    scrubbing.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (e.pointerType !== 'touch') setScrub(null);
  }

  function onPointerLeave(e: PointerEvent) {
    if (!scrubbing.current && e.pointerType === 'mouse') setScrub(null);
  }

  /** Keyboard: arrows move by 1 h, Home = now, End = end of the window. */
  function onKeyDown(e: KeyboardEvent) {
    const stepRatio = STEP_MS / model.span;
    const current = scrub ? scrub.x / 100 : 0;
    let next: number | null;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = current + stepRatio;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = current - stepRatio;
        break;
      case 'End':
        next = 1;
        break;
      case 'Home':
      case 'Escape':
        next = null;
        break;
      default:
        return;
    }
    e.preventDefault();
    setScrub(next == null || next <= 0 ? null : scrubAt(model, data, next));
  }

  /** High and low water in the visible chart window as markers. */
  const extrema = data.extrema
    .filter((e) => e.time.getTime() > model.t0 && e.time.getTime() <= model.t1)
    .map((e) => ({
      type: e.type,
      key: eventKey(e),
      x: ((e.time.getTime() - model.t0) / model.span) * 100,
      y: yOf(e.heightM, model.minH, model.range),
    }))
    .filter((m) => m.x >= 4 && m.x <= 96);

  /** One marker (orange) – sits at "Jetzt" or glides along with the interaction. */
  const marker = scrub ?? { ...model.nowMarker, time: new Date(model.t0), isNow: true };
  const label = marker.isNow ? t`Jetzt` : formatTideTime(marker.time, timeZone);
  const phase = getCurrentTidePhase(data.times, data.heightsM, data.extrema, new Date(at));
  const active = scrub != null;
  const sliderPosX = scrub?.x ?? 0;

  return (
    <div
      className={`mb-5 ${styles['tide-chart-block']}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={onPointerLeave}
      onKeyDown={onKeyDown}
      role="slider"
      aria-label={t`Gezeitenprognose – ziehen oder tippen für Stundenwerte`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(sliderPosX)}
      aria-valuetext={t`${label}, ${formatDecimal(marker.heightM, 2)} Meter MSL`}
      tabIndex={0}
    >
      <div className={styles['tide-chart-wrap']}>
        <svg viewBox="0 0 100 100" className={styles['tide-chart-svg']} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className={styles['tide-gradient-stop-top']} />
              <stop offset="100%" className={styles['tide-gradient-stop-bottom']} />
            </linearGradient>
          </defs>
          <path d={`${model.pathD} L 100 100 L 0 100 Z`} fill={`url(#${gradientId})`} className={styles['tide-chart-area']} />
          <path
            d={model.pathD}
            className={styles['tide-chart-line']}
            fill="none"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {extrema.map((ex) => (
          <div
            key={ex.key}
            className={`${styles['tide-extremum']} ${styles[ex.type === 'high' ? 'tide-extremum--high' : 'tide-extremum--low']}`}
            style={{ left: `${ex.x}%`, top: `${ex.y}%` }}
            aria-hidden="true"
          >
            <span className={styles['tide-extremum-label']}>
              <Icon name={eventIcon(ex.type)} className="h-[9px] w-[9px]" />
              {ex.type === 'high' ? 'HW' : 'NW'}
            </span>
          </div>
        ))}

        <div
          className={`${styles['tide-marker']} ${active ? styles['tide-marker--active'] : ''}`}
          style={{ left: `${marker.x}%` }}
          aria-hidden="true"
        >
          {active && <div className={styles['tide-marker-crosshair']} aria-hidden="true" />}
          <div className={styles['tide-marker-dot']} style={{ top: `${marker.y}%` }} />
          <div className={styles['tide-marker-stem']} style={{ top: `${marker.y}%` }} />
        </div>
      </div>

      <div
        className={[
          styles['tide-now-callout'],
          active && styles['tide-now-callout--active'],
          marker.x < 1 && styles['tide-now-callout--at-origin'],
          marker.x > 55 && styles['tide-now-callout--flip'],
        ]
          .filter(Boolean)
          .join(' ')}
        style={{ left: `${marker.x}%` }}
      >
        <p className={styles['tide-now-callout-label']}>{label}</p>
        <p className={`${styles['tide-now-callout-value']} tabular-nums`}>
          {signed(marker.heightM)} m <span className={styles['tide-now-callout-unit']}>{t`(MSL)`}</span>
        </p>
        {marker.isNow && phase && <p className={styles['tide-now-callout-phase']}>{tidePhaseLabel(phase)}</p>}
      </div>

      <div className={styles['tide-time-slider']} aria-hidden="true">
        <div className={styles['tide-time-slider-track']}>
          <div
            className={`${styles['tide-time-slider-fill']} ${active ? styles['tide-time-slider-fill--active'] : ''}`}
            style={{ width: `${sliderPosX}%` }}
          />
          <div
            className={`${styles['tide-time-slider-thumb']} ${active ? styles['tide-time-slider-thumb--active'] : ''}`}
            style={{ left: `${sliderPosX}%` }}
          />
        </div>
        {scrub && (
          <span className={styles['tide-time-slider-label']} style={{ left: `${sliderPosX}%` }}>
            {formatTideTime(scrub.time, timeZone)}
          </span>
        )}
      </div>

      <div className={styles['tide-axis-labels']}>
        <span className={styles['tide-axis-now']}>{t`Jetzt`}</span>
        <span className={styles['tide-axis-end']}>{model.axisEnd}</span>
      </div>
      <p className={styles['tide-chart-hint']}>{t`Im Diagramm ziehen oder tippen: Uhrzeit & Pegel ablesen`}</p>
    </div>
  );
}

function TideList({ data, at, timeZone }: TidesProps) {
  const [showAllDays, setShowAllDays] = useState(false);
  const days = groupTideEventsByDay(data.extrema, { dayCount: 7, now: new Date(at), timeZone });
  if (days.length === 0) return null;

  /** Next upcoming high or low water (for highlighting in the list). */
  const next = data.extrema.find((e) => e.time.getTime() >= at);

  return (
    <section
      className="mt-1"
      aria-label={showAllDays ? t`Hoch- und Niedrigwasser der nächsten 7 Tage` : t`Hoch- und Niedrigwasser heute`}
    >
      <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-3">{t`Hoch- & Niedrigwasser`}</h4>
      <div className="space-y-4">
        {(showAllDays ? days : days.slice(0, 1)).map((day) => (
          <div key={day.dayStart.getTime()}>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">{day.heading}</p>
            {/* Without bullets VoiceOver no longer announces a list, the role brings it back */}
            {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
            <ul className="space-y-2" role="list">
              {day.events.map((event) => (
                <li key={eventKey(event)}>
                  <TideEventRow event={event} isPast={event.time.getTime() < at} isNext={event === next} timeZone={timeZone} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {days.length > 1 && (
        <button
          type="button"
          className="mt-4 w-full min-h-11 rounded-2xl border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-gray-200 dark:hover:bg-zinc-800"
          aria-expanded={showAllDays}
          onClick={() => setShowAllDays(!showAllDays)}
        >
          {showAllDays ? t`Nur heute anzeigen` : t`Weitere Tage anzeigen (+${days.length - 1})`}
        </button>
      )}
    </section>
  );
}

interface TideEventRowProps {
  event: TideEvent;
  isPast: boolean;
  isNext: boolean;
  timeZone: string | undefined;
}

function TideEventRow({ event, isPast, isNext, timeZone }: TideEventRowProps) {
  const isHigh = event.type === 'high';
  const surface = isPast
    ? 'border-gray-100 bg-gray-50 opacity-60 dark:border-zinc-800 dark:bg-zinc-800/40'
    : isHigh
      ? 'border-blue-200 bg-blue-50 dark:border-blue-800/60 dark:bg-blue-950/40'
      : 'border-amber-200 bg-amber-50 dark:border-amber-800/50 dark:bg-amber-950/30';
  const ring = isNext
    ? `ring-2 ring-offset-1 ring-offset-white dark:ring-offset-zinc-900 ${isHigh ? 'ring-blue-400/70' : 'ring-amber-400/70'}`
    : '';
  return (
    <div className={`tide-event flex items-center justify-between gap-3 rounded-2xl border px-3 py-2.5 sm:px-4 ${surface} ${ring}`}>
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
            isHigh ? 'bg-blue-600 text-white dark:bg-blue-500' : 'bg-amber-500 text-white dark:bg-amber-500'
          }`}
          aria-hidden="true"
        >
          <Icon name={eventIcon(event.type)} className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-800 dark:text-gray-100 truncate">{tideTypeLabel(event.type)}</p>
          {isNext && (
            <p className={`text-xs font-medium ${isHigh ? 'text-blue-700 dark:text-blue-300' : 'text-amber-800 dark:text-amber-300'}`}>
              {t`Als Nächstes`}
            </p>
          )}
        </div>
      </div>
      <div className="text-right shrink-0 tabular-nums">
        <p className="text-base font-semibold text-gray-800 dark:text-gray-100">{formatTideClockTime(event.time, timeZone)}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">{signed(event.heightM)} m {t`(MSL)`}</p>
      </div>
    </div>
  );
}
