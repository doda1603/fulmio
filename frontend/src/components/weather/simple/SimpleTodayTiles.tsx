import { percent } from '$lib/i18n/format';
import { t } from '@lingui/core/macro';
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { IconName } from '$lib/icons/glyphs';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { slide, usePresence } from '$lib/react/transitions';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import { nowDetails, type TodayDetail } from '$lib/weather/todayDetails';
import {
  comfortInstrument,
  pressureInstrument,
  PRESSURE_BOX,
  uvInstrument,
  windInstrument,
  type ComfortInstrument,
  type PressureInstrument,
  type UvInstrument,
  type WindInstrument,
} from '$lib/weather/todayInstruments';
import type { WeatherData } from '$lib/weather/types';
import { finiteOrNull, findDailyIndexByDateKey, getCurrentSlotIndex, getDateKeyInTimezone } from '$lib/weather/utils';
import { Icon } from '../../ui/Icon';
import css from './SimpleTodayTiles.module.css';

interface Props {
  weatherData: WeatherData;
}

// UV arc: five levels of equal width from left (low) to right (extreme)
const UV_CX = 48;
const UV_CY = 54;
const UV_R = 34;
const UV_STROKES = ['stroke-green-500', 'stroke-yellow-400', 'stroke-orange-500', 'stroke-red-600', 'stroke-purple-600'];
const uvPoint = (fraction: number) => {
  const angle = Math.PI * (1 - fraction);
  return `${(UV_CX + UV_R * Math.cos(angle)).toFixed(1)} ${(UV_CY - UV_R * Math.sin(angle)).toFixed(1)}`;
};
// Small gap between the levels
const UV_ARCS = UV_STROKES.map((stroke, i) => ({
  stroke,
  d: `M${uvPoint(i / 5 + 0.012)} A${UV_R} ${UV_R} 0 0 1 ${uvPoint((i + 1) / 5 - 0.012)}`,
}));

// Comfort scale: three zones side by side (fresh, pleasant, muggy)
const COMFORT_FILLS = ['fill-sky-400', 'fill-emerald-400', 'fill-rose-400'];

const slideDetails = slide(240);

// Each tile is a small instrument; values and sentences come from lib/weather/todayInstruments

function windOf(current: WeatherData['current']) {
  const speed = finiteOrNull(current.windSpeed);
  return speed === null
    ? null
    : windInstrument(speed, finiteOrNull(current.windDirection), finiteOrNull(current.windGusts));
}

function uvOf(weatherData: WeatherData, dayIndex: number) {
  const value = finiteOrNull(weatherData.daily.uvIndexMax?.[dayIndex]);
  return value === null ? null : uvInstrument(value);
}

function comfortOf(weatherData: WeatherData, hourIndex: number) {
  const humidity = finiteOrNull(weatherData.current.humidity);
  if (humidity === null) return null;
  const dewPoint = hourIndex >= 0 ? finiteOrNull(weatherData.hourly.dewPoint?.[hourIndex]) : null;
  return comfortInstrument(humidity, dewPoint);
}

export function SimpleTodayTiles({ weatherData }: Props) {
  const now = useStore(minuteClock);
  // What is rarely needed is behind the button below the tiles
  const [showMore, setShowMore] = useState(false);

  const tz = weatherData.location.timezone;
  const dayIndex = Math.max(0, findDailyIndexByDateKey(weatherData, getDateKeyInTimezone(now, tz)));
  const hourIndex = getCurrentSlotIndex(weatherData.hourly?.time, now);

  const wind = windOf(weatherData.current);
  const uv = uvOf(weatherData, dayIndex);
  const comfort = comfortOf(weatherData, hourIndex);
  const pressure = pressureInstrument(
    weatherData.hourly.surfacePressure,
    hourIndex,
    finiteOrNull(weatherData.current.surfacePressure),
  );
  const details = nowDetails(weatherData, hourIndex, dayIndex);

  return (
    <section aria-labelledby="simple-tiles-title" className="@container">
      <h2 id="simple-tiles-title" className="wx-h mb-3">
        {t`Heute im Überblick`}
      </h2>
      {/* Air quality and pollen are in their own card below;
          a leftover tile in the two-column row takes the full width.
          `ti-grid` is there even without the module: the page grid targets it. */}
      <div
        className={`ti-grid ${css['ti-grid']} grid grid-cols-2 gap-3 @3xl:grid-cols-4 [&>*:last-child:nth-child(odd)]:col-span-2 @3xl:[&>*:last-child:nth-child(odd)]:col-span-1`}
      >
        {wind && <WindTile wind={wind} />}
        {uv && <UvTile uv={uv} />}
        {comfort && <ComfortTile comfort={comfort} />}
        {pressure && <PressureTile pressure={pressure} />}
      </div>

      {details.length > 0 && (
        <>
          <button
            type="button"
            className="mt-2 inline-flex min-h-11 items-center gap-1.5 self-start rounded-full px-3 text-sm font-semibold text-gray-100 hover:bg-white/10"
            aria-expanded={showMore}
            onClick={() => setShowMore(!showMore)}
          >
            {showMore ? t`Weniger Werte` : t`Mehr Werte`}
            <Icon name="caret-down" className={`h-4 w-4 transition-transform ${showMore ? 'rotate-180' : ''}`} />
          </button>
          <Details open={showMore} details={details} />
        </>
      )}
    </section>
  );
}

interface TileProps {
  icon: IconName;
  label: string;
  /** glow of the tile: red, green, blue */
  tint: string;
  /** The value in the instrument; for screen readers it comes before the sentence */
  spoken: string;
  title: string;
  detail: string;
  /** behind everything, for example the water */
  backdrop?: ReactNode;
  children: ReactNode;
}

function Tile({ icon, label, tint, spoken, title, detail, backdrop, children }: TileProps) {
  return (
    <div className={`wx-card ${css['ti-tile']} min-w-0 p-4`} style={{ '--tint': tint } as CSSProperties}>
      {backdrop}
      <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-200">
        <Icon name={icon} duotone className="h-5 w-5" />
        {label}
      </p>
      {children}
      <p className="mt-2 text-lg font-bold leading-tight text-gray-900 dark:text-white">
        <span className="sr-only">{spoken}, </span>
        {title}
      </p>
      {detail && <p className="mt-0.5 text-sm leading-snug text-gray-200">{detail}</p>}
    </div>
  );
}

/** Wind rose: the marker sits where the wind comes from and points in its direction */
function WindTile({ wind }: { wind: WindInstrument }) {
  return (
    <Tile icon="wind" label={t`Wind`} tint="94 234 212" spoken={`${wind.speed} km/h`} title={wind.title} detail={wind.detail}>
      <svg className={`${css['ti-art']} mx-auto mt-2 h-32 w-32`} viewBox="0 0 96 96" aria-hidden="true">
        <circle cx="48" cy="48" r="30" fill="none" strokeWidth="2" className={css['ti-track']} />
        <circle cx="48" cy="48" r="26" fill="none" strokeWidth="4" strokeDasharray="1 12.61" className={css['ti-track']} />
        <text x="48" y="11" textAnchor="middle" className={css['ti-label']}>N</text>
        <text x="90" y="52" textAnchor="middle" className={css['ti-label']}>{t({ message: 'O', context: 'east' })}</text>
        <text x="48" y="94" textAnchor="middle" className={css['ti-label']}>S</text>
        <text x="6" y="52" textAnchor="middle" className={css['ti-label']}>W</text>
        {wind.bearing !== null && (
          <g className={css['ti-turn']} style={{ transform: `rotate(${wind.bearing}deg)` }}>
            <path
              d="M48 29 L40.5 13.5 L48 17 L55.5 13.500 Z"
              className={`${css['ti-gust']} fill-teal-300`}
              style={{ animationDuration: `${Math.max(0.7, 3 - wind.speed / 22).toFixed(1)}s` }}
            />
          </g>
        )}
        <text x="48" y="53" textAnchor="middle" className={css['ti-number']}>{wind.speed}</text>
        <text x="48" y="65" textAnchor="middle" className={css['ti-label']}>km/h</text>
      </svg>
    </Tile>
  );
}

function UvTile({ uv }: { uv: UvInstrument }) {
  return (
    <Tile icon="sunglasses" label={t`UV-Index`} tint="253 186 116" spoken={t`Höchstwert heute ${uv.value}`} title={uv.title} detail={uv.detail}>
      <svg className={`${css['ti-art']} mx-auto mt-2 h-32 w-32`} viewBox="0 0 96 96" aria-hidden="true">
        {UV_ARCS.map((arc, i) => (
          <path
            key={arc.stroke}
            d={arc.d}
            fill="none"
            strokeWidth="7"
            strokeLinecap="butt"
            className={`${arc.stroke} ${i === uv.step ? '' : 'opacity-45'}`}
          />
        ))}
        <g className={`${css['ti-turn']} ${css['ti-turn-uv']}`} style={{ transform: `rotate(${uv.needle * 180}deg)` }}>
          <path d={`M${UV_CX} ${UV_CY} H${UV_CX - 24}`} strokeWidth="2.5" strokeLinecap="round" className={css['ti-needle']} />
        </g>
        <circle cx={UV_CX} cy={UV_CY} r="4" className={css['ti-hub']} />
        <text x="48" y="84" textAnchor="middle" className={css['ti-number']}>{uv.value}</text>
      </svg>
    </Tile>
  );
}

/** Comfort scale by dew point: fresh, pleasant, muggy */
function ComfortTile({ comfort }: { comfort: ComfortInstrument }) {
  return (
    <Tile
      icon="drop"
      label={t`Luftfeuchte`}
      tint="56 189 248"
      spoken={t`${comfort.humidity} Prozent`}
      title={comfort.title}
      detail={comfort.detail}
      backdrop={
        <div className={css['ti-water']} style={{ height: `${Math.min(94, comfort.humidity * 0.8)}%` }} aria-hidden="true">
          <svg viewBox="0 0 200 12" preserveAspectRatio="none">
            <path d="M0 6C12 0 38 0 50 6S88 12 100 6S138 0 150 6S188 12 200 6V12H0Z" fill="currentColor" />
          </svg>
        </div>
      }
    >
      <svg className={`${css['ti-art']} mx-auto mt-2 block w-full max-w-[10.5rem]`} viewBox="0 0 132 96" aria-hidden="true">
        <text x="66" y="36" textAnchor="middle" className={`${css['ti-number']} ${css['ti-number-lg']}`}>
          {percent(comfort.humidity)}
        </text>
        {COMFORT_FILLS.map((fill, i) => (
          <rect key={fill} x={6 + i * 41} y="54" width="38" height="8" rx="4" className={fill} />
        ))}
        {/* Label only the ends: three words do not fit side by side, the middle is "angenehm" */}
        <text x="6" y="80" className={css['ti-label']}>{t`frisch`}</text>
        <text x="126" y="80" textAnchor="end" className={css['ti-label']}>{t`schwül`}</text>
        {comfort.marker !== null && (
          <circle cx={6 + comfort.marker * 120} cy="58" r="7" strokeWidth="3" className={css['ti-marker']} />
        )}
      </svg>
    </Tile>
  );
}

/** Course: six hours back (solid) and six ahead (dashed) */
function PressureTile({ pressure }: { pressure: PressureInstrument }) {
  return (
    <Tile icon="gauge" label={t`Luftdruck`} tint="196 181 253" spoken={t`Luftdruck`} title={pressure.title} detail={pressure.detail}>
      <svg
        className={`${css['ti-art']} mx-auto mt-2 block w-full max-w-[10.5rem]`}
        viewBox={`0 -6 ${PRESSURE_BOX.width} 96`}
        aria-hidden="true"
      >
        <path d={`M${pressure.now.x} 0 V${PRESSURE_BOX.height}`} strokeWidth="1" className={css['ti-track']} />
        <path d={pressure.past} fill="none" strokeWidth="2.5" strokeLinecap="round" className={css['ti-pressure']} />
        <path
          d={pressure.future}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray="3 5"
          className={css['ti-pressure']}
        />
        <circle cx={pressure.now.x} cy={pressure.now.y} r="5" strokeWidth="2" className={css['ti-pressure-dot']} />
        <text x={PRESSURE_BOX.padX} y="84" className={css['ti-label']}>{t`−6 Std.`}</text>
        <text x={pressure.now.x} y="84" textAnchor="middle" className={css['ti-label']}>{t`jetzt`}</text>
        <text x={PRESSURE_BOX.width - PRESSURE_BOX.padX} y="84" textAnchor="end" className={css['ti-label']}>{t`+6 Std.`}</text>
      </svg>
    </Tile>
  );
}

function Details({ open, details }: { open: boolean; details: TodayDetail[] }) {
  const [mounted, list] = usePresence(open, slideDetails);
  if (!mounted) return null;
  return (
    <dl ref={list} className="wx-card mt-1 grid grid-cols-2 gap-x-4 gap-y-3 p-4 @xl:grid-cols-4">
      <StillWhenClosed open={open}>
        {details.map((detail) => (
          <div key={detail.label} className="min-w-0">
            <dt className="text-sm text-gray-200">{detail.label}</dt>
            <dd className="text-lg font-bold tabular-nums text-gray-900 dark:text-white">{detail.value}</dd>
            {detail.sub && <dd className="text-sm leading-snug text-gray-200">{detail.sub}</dd>}
          </div>
        ))}
      </StillWhenClosed>
    </dl>
  );
}
