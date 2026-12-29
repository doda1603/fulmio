import { percent } from '$lib/i18n/format';
import { locale } from '$lib/i18n/language';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { useStore } from '$lib/react/useStore';
import { formatPrecipSourceCaption } from '$lib/weather/applyRadarNowcast';
import { minuteClock } from '$lib/weather/clock';
import { STORM_GUST_KMH } from '$lib/weather/icons';
import { getQuarterIcon } from '$lib/weather/slotIcons';
import { finiteOrNull, formatDecimal, getCurrentSlotIndex, slotTemperature } from '$lib/weather/utils';
import { formatTemperature, formatTime, getFogInfo, getTemperatureColorClass, type WeatherData } from '$lib/weatherService';
import css from './Minutely15Forecast.module.css';
import { Icon } from './ui/Icon';
import { WeatherIcon } from './weather/WeatherIcon';

interface Props {
  weatherData: WeatherData;
}

interface Slot {
  time: Date;
  temperature: number | null;
  precipitation: number;
  precipitationProbability: number | null;
  windSpeed: number;
  windGusts: number;
  windDirection: number;
  humidity: number | null;
  dewPoint: number | null;
  icon: string;
  surfacePressure: number | null;
  visibility: number | null;
  /** Minutes of sun in the interval (sunshine mix), null at night or without the mix */
  sunshine: number | null;
  sunshineMeasured: boolean;
}

/** Rows without a value in any card of the strip are hidden instead of showing "–" everywhere. Single gaps stay "–" so the cards line up. */
interface Rows {
  precip: boolean;
  precipProb: boolean;
  pressure: boolean;
  humidity: boolean;
  dewPoint: boolean;
  sunshine: boolean;
}

/** Six hours */
const SLOT_COUNT = 24;
const CARD_WIDTH = 60;
const CARD_GAP = 6;
const PRECIP_BAR_HEIGHT = 28;
/** Dot between two notes, with wide spaces around it */
const ENSP_DOT = '\u2002·\u2002';

/** Wind warning by speed and gusts, null below 40 km/h */
function windWarning(maxWind: number): { word: string; bgColor: string } | null {
  if (maxWind >= 80) return { word: t`Sehr stürmisch`, bgColor: 'bg-red-500/90' };
  if (maxWind >= STORM_GUST_KMH) return { word: t`Stürmisch`, bgColor: 'bg-orange-500/90' };
  if (maxWind >= 40) return { word: t`Windig`, bgColor: 'bg-yellow-500/90' };
  return null;
}

function getPartsInTz(date: Date, tz: string) {
  const fmt = new Intl.DateTimeFormat('de-DE', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

function isDayBySunriseSunset(weatherData: WeatherData, time: Date): boolean {
  const tz = weatherData.location.timezone;
  const at = getPartsInTz(time, tz);
  const dayIdx = weatherData.daily.time.findIndex((d: Date) => {
    const day = getPartsInTz(d, tz);
    return day.year === at.year && day.month === at.month && day.day === at.day;
  });
  if (dayIdx >= 0) {
    const s = weatherData.daily.sunrise?.[dayIdx];
    const e = weatherData.daily.sunset?.[dayIdx];
    if (s instanceof Date && e instanceof Date) return time >= s && time < e;
  }
  return at.hour >= 6 && at.hour <= 20;
}

/** Nearest hour, to align wind and humidity with the hourly dataset */
function nearestHour(weatherData: WeatherData, t: Date): number {
  const hours = weatherData.hourly?.time ?? [];
  let nearest = 0;
  let best = Number.POSITIVE_INFINITY;
  for (let k = 0; k < hours.length; k++) {
    const diff = Math.abs(hours[k].getTime() - t.getTime());
    if (diff < best) {
      best = diff;
      nearest = k;
    }
  }
  return nearest;
}

function buildSlot(weatherData: WeatherData, time: Date, idx: number, isCurrent: boolean): Slot {
  const { minutely15: quarters, hourly, current, sunshine } = weatherData;
  const hIdx = nearestHour(weatherData, time);
  // The SDK marks missing values as NaN, finiteOrNull turns them into null.
  // Only the current slot may show the measured temperature instead.
  const temperature = slotTemperature(quarters?.temperature?.[idx], current.temperature, isCurrent);
  const humidity = finiteOrNull(hourly?.humidity?.[hIdx]) ?? finiteOrNull(current.humidity);
  const pressure = finiteOrNull(hourly?.surfacePressure?.[hIdx]) ?? finiteOrNull(current.surfacePressure);
  const isDayFlag = finiteOrNull(quarters?.isDay?.[idx]);
  const isDay = isDayFlag != null ? isDayFlag === 1 : isDayBySunriseSunset(weatherData, time);
  const sunSeconds = sunshine && isDay ? finiteOrNull(quarters?.sunshineDuration?.[idx]) : null;
  const observedUntil = sunshine?.observedUntil;

  return {
    time,
    temperature,
    precipitation: finiteOrNull(quarters?.precipitation?.[idx]) ?? 0,
    // Many models have no 15-min probability: fall back to the hour
    precipitationProbability:
      finiteOrNull(quarters?.precipitationProbability?.[idx]) ?? finiteOrNull(hourly?.precipitationProbability?.[hIdx]),
    windSpeed: Math.round((finiteOrNull(hourly?.windSpeed?.[hIdx]) ?? finiteOrNull(current.windSpeed)) || 0),
    windGusts: Math.round(finiteOrNull(hourly?.windGusts?.[hIdx]) ?? finiteOrNull(current.windGusts) ?? 0),
    windDirection: (finiteOrNull(hourly?.windDirection?.[hIdx]) ?? finiteOrNull(current.windDirection)) || 0,
    humidity: humidity != null ? Math.round(humidity) : null,
    dewPoint: finiteOrNull(hourly?.dewPoint?.[hIdx]),
    // Shared quarter-hour icon; this row may show the measured temperature for "now"
    icon: getQuarterIcon(weatherData, idx, { temperature }),
    surfacePressure: pressure != null ? Math.round(pressure) : null,
    visibility: finiteOrNull(hourly?.visibility?.[hIdx]),
    sunshine: sunSeconds != null ? Math.round(sunSeconds / 60) : null,
    sunshineMeasured: !!observedUntil && time.getTime() <= observedUntil.getTime(),
  };
}

function buildSlots(weatherData: WeatherData, currentIndex: number): Slot[] {
  const times = (weatherData.minutely15?.time ?? []).slice(currentIndex, currentIndex + SLOT_COUNT);
  return times.map((time, i) => buildSlot(weatherData, time, currentIndex + i, i === 0));
}

function rowsOf(slots: Slot[]): Rows {
  return {
    precip: slots.some((s) => s.precipitation > 0),
    precipProb: slots.some((s) => s.precipitationProbability != null),
    pressure: slots.some((s) => s.surfacePressure != null),
    humidity: slots.some((s) => s.humidity != null),
    dewPoint: slots.some((s) => s.dewPoint != null),
    sunshine: slots.some((s) => s.sunshine != null),
  };
}

function precipBarHeight(mm: number, scaleMax: number): number {
  if (!(mm > 0)) return 0;
  return Math.max(3, Math.round((Math.min(mm, scaleMax) / scaleMax) * PRECIP_BAR_HEIGHT));
}

function isMidnight(t: Date, tz: string): boolean {
  const p = getPartsInTz(t, tz);
  return p.hour === 0 && p.minute === 0;
}

function getDayLabel(t: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short', day: 'numeric', month: 'numeric' }).format(t);
}

function formatMm(mm: number): string {
  if (!(mm > 0)) return '0';
  return formatDecimal(mm, 1);
}

function formatFogDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)}m` : `${formatDecimal(meters / 1000, 1)}km`;
}

/** The next six hours in quarter hours, expanded in the rain card */
export function Minutely15Forecast({ weatherData }: Props) {
  const now = useStore(minuteClock);
  // Pressure, humidity, dew point and fog come from the hourly data and are
  // the same for four slots in a row, so they stay folded by default.
  const [showDetails, setShowDetails] = useState(false);

  const tz = weatherData.location.timezone;
  // Current 15-min slot (last slot <= now), refreshed by the minute clock
  const currentIndex = Math.max(0, getCurrentSlotIndex(weatherData.minutely15?.time ?? [], now));
  const slots = buildSlots(weatherData, currentIndex);
  const rows = rowsOf(slots);
  const scaleMax = Math.max(0.5, ...slots.map((s) => s.precipitation || 0));

  const radarUntil = weatherData.precipSourceUntil;
  const precipSourceCaption = radarUntil ? formatPrecipSourceCaption(radarUntil, tz) : null;
  const isRadarSlot = (t: Date) => !!radarUntil && !!precipSourceCaption && t.getTime() <= radarUntil.getTime() + 30_000;

  // "bis 16:10 Satellit" as long as measured intervals are in the strip
  const sunMeasuredUntil = slots.some((s) => s.sunshineMeasured) ? weatherData.sunshine?.observedUntil : null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-3 pb-2">
        {precipSourceCaption && radarUntil ? (
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-gray-300"
            title={precipSourceCaption}
          >
            <span className="inline-flex items-center gap-1.5">
              <span className={`${css['mf-bar-radar']} inline-block h-3 w-2 rounded-sm`} aria-hidden="true" />
              {t`Radar (DWD) bis ${formatTime(radarUntil, tz)}`}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className={`${css['mf-bar-model']} inline-block h-3 w-2 rounded-sm`} aria-hidden="true" />
              {t`danach Modell`}
            </span>
          </div>
        ) : (
          <p className="text-xs text-gray-500 dark:text-gray-400">{t`Nächste 6 Stunden, Modell`}</p>
        )}
        <button
          type="button"
          className="mf-toggle -mr-2 inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-xs font-semibold text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-zinc-800"
          aria-expanded={showDetails}
          onClick={() => setShowDetails(!showDetails)}
        >
          {showDetails ? t`Weniger Werte` : t`Mehr Werte`}
          <Icon name="caret-down" className={`h-3.5 w-3.5 transition-transform ${showDetails ? 'rotate-180' : ''}`} />
        </button>
      </div>

      <div
        className={`${css['mf-strip']} -mx-1 snap-x snap-mandatory overflow-x-auto px-1 pb-2 scroll-px-1`}
        aria-label={t`15-Minuten-Werte, zum Blättern seitlich wischen`}
      >
        <div className="flex" style={{ gap: CARD_GAP, width: 'max-content' }}>
          {slots.map((slot, i) => {
            const radar = isRadarSlot(slot.time);
            return (
              <Card
                key={i}
                slot={slot}
                tz={tz}
                isNow={i === 0}
                source={precipSourceCaption ? (radar ? t`Radar` : t`Modell`) : null}
                modelStart={!radar && i > 0 && isRadarSlot(slots[i - 1].time)}
                dayStart={i > 0 && isMidnight(slot.time, tz)}
                barHeight={precipBarHeight(slot.precipitation, scaleMax)}
                rows={rows}
                showDetails={showDetails}
              />
            );
          })}
        </div>
      </div>

      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        {t`Wind in km/h`}
        {rows.sunshine && (
          <>
            {ENSP_DOT}
            <Icon name="sun" className="inline h-3.5 w-3.5 align-text-bottom" />{' '}
            {sunMeasuredUntil ? t`Sonne in Minuten, bis ${formatTime(sunMeasuredUntil, tz)} per Satellit gemessen` : t`Sonne in Minuten`}
          </>
        )}
        {precipSourceCaption && `${ENSP_DOT}${t`Radardaten: Deutscher Wetterdienst`}`}
      </p>
    </div>
  );
}

interface CardProps {
  slot: Slot;
  tz: string;
  isNow: boolean;
  /** Where the precipitation comes from, null without radar */
  source: string | null;
  /** First slot after the radar, first slot of a day */
  modelStart: boolean;
  dayStart: boolean;
  barHeight: number;
  rows: Rows;
  showDetails: boolean;
}

function Card({ slot: s, tz, isNow, source, modelStart, dayStart, barHeight, rows, showDetails }: CardProps) {
  const maxWind = Math.max(s.windSpeed, s.windGusts);
  const warning = windWarning(maxWind);
  return (
    <div
      className={`mf-card relative flex shrink-0 snap-start flex-col items-center rounded-[0.9rem] px-1 pt-1 pb-2 text-center ${
        isNow
          ? 'mf-now bg-blue-50 ring-2 ring-blue-500 ring-inset dark:bg-blue-500/10 dark:ring-blue-400'
          : 'bg-gray-50 dark:bg-zinc-800/60'
      }`}
      style={{ width: CARD_WIDTH }}
      aria-current={isNow ? 'time' : undefined}
    >
      {(modelStart || dayStart) && (
        <span
          className={`mf-sep pointer-events-none absolute top-0 bottom-0 w-px ${
            modelStart ? 'mf-sep-model bg-blue-400 dark:bg-blue-400/70' : 'bg-gray-300 dark:bg-zinc-600'
          }`}
          style={{ left: -(CARD_GAP / 2 + 0.5) }}
          aria-hidden="true"
        />
      )}

      <div className="flex h-5 items-center justify-center">
        {isNow ? (
          <span className="rounded-full bg-blue-600 px-1.5 text-xs leading-4 font-bold tracking-wide text-white uppercase">
            {t`Jetzt`}
          </span>
        ) : modelStart ? (
          <span className="mf-model-pill rounded-full bg-blue-100 px-1.5 text-xs leading-4 font-bold text-blue-800 dark:bg-blue-500/20 dark:text-blue-200">
            {t`Modell`}
          </span>
        ) : (
          dayStart && (
            <span className="mf-day-pill rounded-full bg-gray-200 px-1 text-xs leading-4 font-bold text-gray-700 dark:bg-zinc-700 dark:text-gray-200">
              {getDayLabel(s.time, tz)}
            </span>
          )
        )}
      </div>

      <div className="text-xs font-semibold tabular-nums text-gray-700 dark:text-gray-200">{formatTime(s.time, tz)}</div>

      <div className="relative my-0.5 flex h-8 w-8 items-center justify-center text-xl">
        <WeatherIcon icon={s.icon} className="h-8 w-8" />
        {warning && (
          <div
            className={`absolute -top-1 -right-2 ${warning.bgColor} flex h-5 w-5 items-center justify-center rounded-full border border-white shadow-md dark:border-gray-700`}
            title={`${warning.word}: ${maxWind} km/h`}
          >
            <Icon name="wind" className="h-3 w-3 text-white" />
          </div>
        )}
      </div>

      {s.temperature != null ? (
        <div className={`text-sm font-bold tracking-tight tabular-nums ${getTemperatureColorClass(s.temperature)}`}>
          {formatTemperature(s.temperature, 1)}°
        </div>
      ) : (
        <div className="text-sm font-bold tracking-tight tabular-nums text-gray-400 dark:text-gray-500" title={t`Keine Temperaturprognose`}>
          –°
        </div>
      )}

      {rows.precip && (
        <div
          className="mf-track mt-1 flex w-5 items-end justify-center overflow-hidden rounded-md bg-gray-200/70 dark:bg-white/5"
          style={{ height: PRECIP_BAR_HEIGHT }}
          title={`${formatMm(s.precipitation)} mm · ${source ?? t`Modell`}`}
        >
          {barHeight > 0 && (
            <span
              className={`${css[source === 'Radar' ? 'mf-bar-radar' : 'mf-bar-model']} block w-full rounded-t-[3px]`}
              style={{ height: barHeight }}
            />
          )}
        </div>
      )}
      <div
        className={`mt-1 text-xs leading-4 font-semibold tabular-nums ${
          s.precipitation > 0 ? 'mf-accent-blue text-blue-700 dark:text-blue-300' : 'text-gray-500 dark:text-gray-400'
        }`}
      >
        {formatMm(s.precipitation)} mm{' '}{source && <span className="sr-only">({source})</span>}
      </div>
      {rows.sunshine && <Sunshine minutes={s.sunshine} measured={s.sunshineMeasured} />}
      {rows.precipProb && (
        <div
          className={`text-xs leading-4 tabular-nums ${
            (s.precipitationProbability ?? 0) >= 30
              ? 'mf-accent-blue font-semibold text-blue-700 dark:text-blue-300'
              : 'text-gray-500 dark:text-gray-400'
          }`}
        >
          {s.precipitationProbability != null ? (
            <span className="inline-flex items-center gap-0.5">
              <Icon name="umbrella" className="h-3.5 w-3.5" />
              {percent(Math.round(s.precipitationProbability))}
            </span>
          ) : (
            '–'
          )}
        </div>
      )}

      <div
        className="mt-1.5 flex items-center justify-center gap-0.5 text-xs font-semibold tabular-nums text-gray-700 dark:text-gray-200"
        title={t`Wind ${s.windSpeed} km/h, Böen ${s.windGusts} km/h`}
      >
        <svg
          className="h-3 w-3 shrink-0"
          viewBox="0 0 24 24"
          fill="currentColor"
          style={{ transform: `rotate(${s.windDirection + 180}deg)` }}
          aria-hidden="true"
        >
          <path d="M12 2L8 10H11V22H13V10H16L12 2Z" />
        </svg>
        {s.windSpeed}
      </div>

      {showDetails && <CardDetails slot={s} rows={rows} />}
    </div>
  );
}

function Sunshine({ minutes, measured }: { minutes: number | null; measured: boolean }) {
  return (
    <div
      className={`text-xs leading-4 tabular-nums ${
        (minutes ?? 0) > 0 ? 'font-semibold text-amber-700 dark:text-amber-300' : 'text-gray-500 dark:text-gray-400'
      }`}
      title={minutes != null ? measured ? t`${minutes} min Sonne (gemessen)` : t`${minutes} min Sonne` : t`Keine Sonne möglich`}
    >
      {minutes != null ? (
        <span className="inline-flex items-center gap-0.5">
          <Icon name="sun" className="h-3.5 w-3.5" />
          {minutes}′{measured && <span className="sr-only">{' '}{t`gemessen`}</span>}
        </span>
      ) : (
        '–'
      )}
    </div>
  );
}

function CardDetails({ slot: s, rows }: { slot: Slot; rows: Rows }) {
  const fog = s.visibility != null && s.visibility < 5000 ? getFogInfo(s.visibility, null) : null;
  return (
    <div className="mf-divider mt-1.5 w-full border-t border-gray-200/80 pt-1 text-xs leading-4 text-gray-500 dark:border-white/5 dark:text-gray-400">
      {rows.pressure && (
        <div className="tabular-nums">
          {s.surfacePressure ?? '–'}
          <span className="opacity-70">{' '}hPa</span>
        </div>
      )}
      {rows.humidity && (
        <div className="tabular-nums">
          <span className="opacity-70">{t`LF`}</span> {s.humidity != null ? `${s.humidity}%` : '–'}
        </div>
      )}
      {rows.dewPoint && (
        <div className="tabular-nums">
          <span className="opacity-70">{t`TP`}</span> {s.dewPoint != null ? `${formatDecimal(s.dewPoint, 1)}°` : '–'}
        </div>
      )}
      {fog && (fog.hasFog || fog.hasMist) && (
        <div className="flex items-center justify-center gap-0.5">
          <Icon name="cloud-fog" label={t`Nebel`} className="h-3.5 w-3.5" />
          {fog.visibility != null && formatFogDistance(fog.visibility)}
        </div>
      )}
    </div>
  );
}
