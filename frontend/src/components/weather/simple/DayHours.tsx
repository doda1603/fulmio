import { t } from '@lingui/core/macro';
import { hourTime, percent } from '$lib/i18n/format';
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { slide, usePresence } from '$lib/react/transitions';
import { useWidth } from '$lib/react/useWidth';
import { hourFacts, type DayHour } from '$lib/weather/dayHours';
import { buildHourlyCurve, CURVE_HEIGHT, type HourlyCurve } from '$lib/weather/hourlyCurve';
import { formatPrecipAmount, spokenPrecip } from '$lib/weather/precipKind';
import { describeHour } from '$lib/weather/simpleForecast';
import type { WeatherData } from '$lib/weather/types';
import { Icon } from '../../ui/Icon';
import { WeatherIcon } from '../WeatherIcon';
import css from './DayHours.module.css';

interface Props {
  /** data that the `index` of the hours refers to */
  data: WeatherData;
  hours: DayHour[];
  /** "Heute", "Mittwoch" … for screen readers */
  dayLabel: string;
}

/** Columns in px at a 16px base font size: this way all 24 hours fit side by side on a computer */
const COLUMN_MIN = 48;
const COLUMN_MAX = 68;
/** Left and right margin of the strip combined; `clientWidth` includes it */
const PADDING = 16;
/** Distance of the degree number above its point, as in the strip in the header */
const LABEL_LIFT = 30;
/** On the phone, the strip starts with the morning; the night before is off to the left */
const MORNING = 6;

const rem = (px: number) => `${px / 16}rem`;
const slideFacts = slide(220);

function columnFor(boxWidth: number, count: number): number {
  if (!boxWidth || count === 0) return COLUMN_MIN;
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const fitting = ((boxWidth / root) * 16 - PADDING) / count;
  return Math.max(COLUMN_MIN, Math.min(COLUMN_MAX, Math.floor(fitting * 10) / 10));
}

/**
 * Hours of an expanded day: the same curve as the strip in the header, plus amount and wind.
 * Tapping an hour shows all other values below.
 */
export function DayHours({ data, hours, dayLabel }: Props) {
  const [measure, boxWidth] = useWidth();
  // Remembered by time of day: the list moves on every hour
  const [chosen, setChosen] = useState<number | null>(null);

  const track = useRef<HTMLUListElement>(null);
  const startAtMorning = useEffectEvent(() => {
    const scroller = track.current?.parentElement;
    const at = hours.findIndex((h) => h.hour === MORNING);
    if (scroller && at > 0 && hours[0].hour < MORNING) {
      scroller.scrollLeft = ((at - 0.4) / hours.length) * scroller.scrollWidth;
    }
  });
  useLayoutEffect(() => {
    startAtMorning();
  }, []);

  const curve = buildHourlyCurve(hours, columnFor(boxWidth, hours.length));
  const active = hours.find((h) => h.time.getTime() === chosen) ?? null;
  const wet = hours.some((h) => formatPrecipAmount(h.precipitation) !== null);
  const windy = hours.some((h) => h.windSpeed !== null);

  if (!curve) return null;
  return (
    <div className="mt-4">
      <h3 className="text-sm font-semibold text-white">{t`Stunde für Stunde`}</h3>

      <div className={css['dh-scroller']} ref={measure}>
        <ul ref={track} className={css['dh-track']} style={{ width: rem(curve.width) }} aria-label={t`Stunden, ${dayLabel}`}>
          {hours.map((hour, i) => {
            const time = hour.time.getTime();
            const on = hour === active;
            return (
              <li key={time} className="min-w-0 flex-1">
                <HourColumn hour={hour} on={on} y={curve.ys[i]} wet={wet} windy={windy} onChoose={() => setChosen(on ? null : time)} />
              </li>
            );
          })}

          <Curve curve={curve} hours={hours} active={active} />
        </ul>
      </div>

      <HourValues data={data} active={active} wet={wet} windy={windy} />
    </div>
  );
}

interface ColumnProps {
  hour: DayHour;
  on: boolean;
  /** height of the curve at this hour */
  y: number;
  /** Something falls on this day, or there are wind values; otherwise the row is missing everywhere */
  wet: boolean;
  windy: boolean;
  onChoose: () => void;
}

function HourColumn({ hour, on, y, wet, windy, onChoose }: ColumnProps) {
  const prob = hour.precipProbability === null ? null : Math.round(hour.precipProbability);
  return (
    <button
      type="button"
      className={on ? `${css['dh-hour']} ${css['dh-on']}` : css['dh-hour']}
      aria-pressed={on}
      aria-label={`${hourTime(hour.hour)}, ${t`${Math.round(hour.temperature)} Grad`}${spokenPrecip(prob, hour.precipitation)}`}
      onClick={onChoose}
    >
      <span className="text-xs font-medium leading-4 tabular-nums text-gray-200">{hour.hour}</span>
      <WeatherIcon icon={hour.icon} className="my-1 h-8 w-8" />
      <span className="relative block w-full" style={{ height: rem(CURVE_HEIGHT) }}>
        <span
          className="absolute inset-x-0 text-sm font-semibold leading-5 tabular-nums text-white"
          style={{ top: rem(y - LABEL_LIFT) }}
        >
          {Math.round(hour.temperature)}°
        </span>
      </span>
      <span className="mt-1 h-4 text-xs font-semibold leading-4 tabular-nums text-sky-300">
        {prob !== null && prob >= 10 ? percent(prob) : ''}
      </span>
      {wet && (
        <span className="h-4 whitespace-nowrap text-xs leading-4 tabular-nums text-sky-200">
          {formatPrecipAmount(hour.precipitation) ?? ''}
        </span>
      )}
      {windy && (
        <span className="mt-1 flex h-4 items-center gap-0.5 text-xs leading-4 tabular-nums text-gray-300">
          {hour.windSpeed !== null && (
            <>
              {hour.windDirection !== null && (
                <span className="inline-flex" style={{ rotate: `${hour.windDirection + 180}deg` }}>
                  <Icon name="arrow-up" className="h-3 w-3" />
                </span>
              )}
              {Math.round(hour.windSpeed)}
            </>
          )}
        </span>
      )}
    </button>
  );
}

function Curve({ curve, hours, active }: { curve: HourlyCurve; hours: DayHour[]; active: DayHour | null }) {
  const uid = useId();
  return (
    <svg
      className="pointer-events-none absolute left-0"
      viewBox={`0 0 ${curve.width} ${curve.height}`}
      style={{ top: rem(64), width: rem(curve.width), height: rem(curve.height) }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${uid}-temp`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={curve.width} y2="0">
          {curve.stops.map((stop, i) => (
            <stop key={i} offset={`${stop.offset}%`} stopColor={stop.color} />
          ))}
        </linearGradient>
        <linearGradient id={`${uid}-fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={`${uid}-mask`} maskUnits="userSpaceOnUse" x="0" y="0" width={curve.width} height={curve.height}>
          <rect width={curve.width} height={curve.height} fill={`url(#${uid}-fade)`} />
        </mask>
      </defs>
      <path d={curve.area} fill={`url(#${uid}-temp)`} mask={`url(#${uid}-mask)`} />
      <path
        d={curve.line}
        fill="none"
        stroke={`url(#${uid}-temp)`}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d={curve.bars} fill="#7dd3fc" opacity="0.9" />
      {hours.map((hour, i) => (
        <circle
          key={hour.time.getTime()}
          cx={curve.xs[i]}
          cy={curve.ys[i]}
          r={hour === active ? 6 : 2.5}
          fill={hour === active ? '#fff' : curve.stops[i].color}
          className={css['dh-dot']}
        />
      ))}
    </svg>
  );
}

interface ValuesProps {
  data: WeatherData;
  active: DayHour | null;
  wet: boolean;
  windy: boolean;
}

/** All values of the tapped hour, otherwise a sentence on what the rows above mean */
function HourValues({ data, active, wet, windy }: ValuesProps) {
  const [mounted, box] = usePresence(active !== null, slideFacts);
  const rain = wet ? t`Regenrisiko und Menge` : t`Regenrisiko in %`;
  const rows = windy ? t`${rain}, Wind in km/h` : rain;
  return (
    <div aria-live="polite">
      {mounted && (
        <div ref={box} className="rounded-2xl bg-white/10 p-3">
          <StillWhenClosed open={active !== null}>
            {active && (
              <>
                <p className="text-sm font-semibold text-white">
                  {`${hourTime(active.hour)} · ${Math.round(active.temperature)}°, ${describeHour(data, active.index).description}`}
                </p>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
                  {hourFacts(data, active.index).map((fact) => (
                    <div key={fact.label} className="min-w-0">
                      <dt className="text-xs text-gray-300">{fact.label}</dt>
                      <dd className="text-sm font-semibold tabular-nums text-white">
                        {fact.value}{' '}
                        {fact.sub && <span className="block text-xs font-normal text-gray-300">{fact.sub}</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
          </StillWhenClosed>
        </div>
      )}
      {!active && (
        <p className="text-xs text-gray-300">
          {`${rows}. ${t`Stunde antippen für alle Werte.`}`}
        </p>
      )}
    </div>
  );
}
