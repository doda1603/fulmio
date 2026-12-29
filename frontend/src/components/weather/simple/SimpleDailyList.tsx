import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { percent, listOf } from '$lib/i18n/format';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { slide, usePresence } from '$lib/react/transitions';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import { pickDayHours } from '$lib/weather/dayHours';
import { findBestDay } from '$lib/weather/dayOverview';
import { generateDailySummary } from '$lib/weather/descriptions';
import { getModelAgreementHex, getModelAgreementLabel, getTemperatureHex, getUvLevel } from '$lib/weather/levels';
import { ListTravel } from '$lib/weather/listTravel';
import { formatPrecipAmount, spokenPrecip } from '$lib/weather/precipKind';
import { buildDayParts, buildDayRows, dailyBasis, type DayRow } from '$lib/weather/simpleForecast';
import type { WeatherData } from '$lib/weather/types';
import { formatTime, getDailyDateKey, getDateKeyInTimezone, getWindDirection, zonedMidnight, TOMORROW } from '$lib/weather/utils';
import { daySky, daySkyStyle, miniRidge } from '$lib/weather/world/daySky';
import type { ConsensusData } from '$lib/weatherService';
import { Icon } from '../../ui/Icon';
import { WeatherIcon } from '../WeatherIcon';
import { DayHours } from './DayHours';
import css from './SimpleDailyList.module.css';

interface Props {
  /** data of the chosen model */
  weatherData: WeatherData;
  consensus: ConsensusData | null;
  /** Hours from the consensus (`buildConsensusHourly`); until they are there, the list calculates with the model */
  consensusHourly?: WeatherData | null;
  /** Data with the hours of the strip in the header (`withConsensusHours`) */
  hourlyData: WeatherData;
  consensusStatus: 'loading' | 'ok' | 'failed';
  /** days visible without "Alle anzeigen" */
  initialDays?: number;
  /** "Wie sicher ist das?" on a day (YYYY-MM-DD): shows it in the chart of all runs */
  onCertainty?: (dateKey: string) => void;
}

/** Shared scale for all bars, so they do not jump when expanding */
interface Scale {
  min: number;
  range: number;
}

const slideDay = slide(260);

function oneDecimal(value: number): string {
  return value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function sourceLabel(consensus: ConsensusData | null, status: Props['consensusStatus']): string {
  if (consensus) return t`Mittel aus ${consensus.modelsUsed.length} Wettermodellen`;
  return status === 'loading' ? t`Vorläufig aus einem Wettermodell` : t`Aus einem Wettermodell`;
}

function bestDayTitle(best: DayRow, date: Date, timeZone: string): string {
  if (best.isToday) return t`Heute ist der schönste Tag der Woche`;
  if (best.label === TOMORROW) return t`Morgen wird der schönste Tag`;
  return t`${new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone }).format(date)} wird der schönste Tag`;
}

function bestDaySub(best: DayRow): string {
  const parts = [
    best.tempMax !== null ? `${Math.round(best.tempMax)}°` : null,
    best.sunshineHours !== null ? t`${Math.round(best.sunshineHours)} Std. Sonne` : null,
  ].filter((part) => part !== null);
  const prob = best.precipProbability;
  const amount = formatPrecipAmount(best.precipitation);
  if (prob === null || prob <= 10) return `${listOf(parts)}, ${t`trocken`}`;
  const risk = `${t({ message: 'Regenrisiko', context: 'in a sentence' })} ${percent(Math.round(prob))}`;
  return `${listOf(parts)}, ${amount ? `${risk} (${amount})` : risk}`;
}

function scaleOf(rows: DayRow[]): Scale {
  const temps = rows.flatMap((r) => (r.tempMin !== null ? [r.tempMin, r.tempMax ?? r.tempMin] : []));
  if (temps.length === 0) return { min: 0, range: 1 };
  const min = Math.min(...temps);
  return { min, range: Math.max(1, Math.max(...temps) - min) };
}

/** On the phone the bar lies across, in the tall windows it stands upright (styles) */
function barStyle(row: DayRow, scale: Scale): CSSProperties {
  if (row.tempMin === null || row.tempMax === null) return { display: 'none' };
  const from = ((row.tempMin - scale.min) / scale.range) * 100;
  const size = Math.max(8, ((row.tempMax - row.tempMin) / scale.range) * 100);
  return {
    '--from': from.toFixed(1),
    '--size': Math.min(size, 100 - from).toFixed(1),
    '--cold': getTemperatureHex(row.tempMin),
    '--warm': getTemperatureHex(row.tempMax),
  } as CSSProperties;
}

const useTodayKey = (tz: string): string => getDateKeyInTimezone(useStore(minuteClock), tz);

/**
 * Days of the list. Own hooks, so the compiler memoizes the result: it is only calculated
 * with new data and when the day changes, not every minute and not on every tap on a day.
 */
function useDays(weatherData: WeatherData, consensus: ConsensusData | null, consensusHourly: WeatherData | null) {
  const tz = weatherData.location.timezone;
  const todayKey = useTodayKey(tz);
  // The same basis as the shared image: daily values from the consensus, and with its hours
  // also times of day, icons and gusts
  const { dailyData, hourly } = dailyBasis(weatherData, consensus, consensusHourly);
  const rows = buildDayRows(dailyData, zonedMidnight(todayKey, tz), consensus);
  return {
    rows,
    dailyData,
    /** hours the list calculates with */
    mixed: hourly,
    /** Note on the clearly nicest day of the week */
    bestDay: findBestDay(rows),
    scale: scaleOf(rows),
    hasAgreement: rows.some((r) => r.agreement !== null),
  };
}

export function SimpleDailyList({
  weatherData,
  consensus,
  consensusHourly = null,
  hourlyData,
  consensusStatus,
  initialDays = 7,
  onCertainty,
}: Props) {
  const now = useStore(minuteClock);
  const tz = weatherData.location.timezone;
  const { rows, dailyData, mixed, bestDay, scale, hasAgreement } = useDays(weatherData, consensus, consensusHourly);

  // `expanded` is the direction and applies from the tap, `showAll` keeps the further days in the DOM
  // until they have finished collapsing
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  // Drives height and scroll position itself, frame by frame. So React sets neither margin, clip-path,
  // opacity nor transform on the list and the children of its entries.
  const list = useRef<HTMLUListElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const [travel] = useState(() => new ListTravel());
  useEffect(() => () => travel.stop(), [travel]);

  function toggleAll() {
    if (!list.current || !moreButton.current) return;
    setExpanded(!expanded);
    travel.run(list.current, moreButton.current, !expanded, (all) => flushSync(() => setShowAll(all)));
  }

  if (rows.length === 0) return null;
  return (
    <section className="dl" aria-labelledby="simple-daily-title">
      <div className="px-1">
        <h2 id="simple-daily-title" className="wx-h px-0!">
          {rows.length > initialDays ? t`Die nächsten ${rows.length} Tage` : t`Die nächsten Tage`}
        </h2>
        <p className="mt-0.5 text-sm text-gray-300" aria-live="polite">
          {t`${sourceLabel(consensus, consensusStatus)}, Tag antippen für Details`}
        </p>
        {bestDay && (
          <p className="mt-2.5 flex items-center gap-2.5 text-sm text-white">
            <Icon name="star" duotone className={`${css['dl-star']} h-6 w-6 shrink-0 text-amber-300`} />
            <span>
              <strong className="font-semibold">{bestDayTitle(bestDay, dailyData.daily.time[bestDay.index], tz)}:</strong>{' '}
              {bestDaySub(bestDay)}
            </span>
          </p>
        )}
      </div>

      <ul className={css['dl-grid']} ref={list}>
        {(showAll ? rows : rows.slice(0, initialDays)).map((row, position) => {
          const open = openIndex === row.index;
          return (
            <Day
              key={row.index}
              row={row}
              more={position >= initialDays}
              best={bestDay?.index === row.index}
              open={open}
              scale={scale}
              hasAgreement={hasAgreement}
              onToggle={() => setOpenIndex(open ? null : row.index)}
            >
              {open && (
                <DayDetails
                  row={row}
                  dailyData={dailyData}
                  mixed={mixed}
                  hourlyData={hourlyData}
                  now={now}
                  tz={tz}
                  onCertainty={onCertainty}
                />
              )}
            </Day>
          );
        })}
      </ul>

      {hasAgreement && (
        <p className="mt-3 px-1 text-xs text-gray-300">
          {t`Zahl im Ring: Konsens-Score, so einig sind sich die Wettermodelle (100 = völlig einig).`}
        </p>
      )}

      {rows.length > initialDays && (
        <button
          type="button"
          ref={moreButton}
          onClick={toggleAll}
          className="mt-3 min-h-12 w-full rounded-full bg-white/12 text-sm font-semibold text-white transition-colors hover:bg-white/20"
        >
          {expanded ? t`Weniger Tage anzeigen` : t`Alle ${rows.length} Tage anzeigen`}
        </button>
      )}
    </section>
  );
}

interface DayProps {
  row: DayRow;
  /** one of the further days that `ListTravel` moves in and out */
  more: boolean;
  best: boolean;
  open: boolean;
  scale: Scale;
  /** At least one day has a consensus score, then every day keeps the space for it */
  hasAgreement: boolean;
  onToggle: () => void;
  /** details while the day is open */
  children: ReactNode;
}

function Day({ row, more, best, open, scale, hasAgreement, onToggle, children }: DayProps) {
  const [mounted, details] = usePresence(open, slideDay);
  const prob = row.precipProbability !== null ? Math.round(row.precipProbability) : null;
  const amount = formatPrecipAmount(row.precipitation);
  const low = row.tempMin !== null ? Math.round(row.tempMin) : null;
  const high = row.tempMax !== null ? Math.round(row.tempMax) : null;
  const degrees = low !== null && high !== null ? t`${low} bis ${high} Grad` : t`${high ?? low ?? ''} Grad`;
  const agreement = row.agreement !== null ? `, ${t`Einigkeit der Modelle ${Math.round(row.agreement)} von 100`}` : '';

  return (
    <li className="contents" data-more={more ? '' : undefined}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`simple-day-${row.index}`}
        className={open ? `${css['dl-day']} ${css['dl-open']}` : css['dl-day']}
        style={daySkyStyle(daySky(row.icon, row.tempMax)) as CSSProperties}
      >
        {/* Small landscape in the window */}
        <svg className={css['dl-ridge']} viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
          <path d={miniRidge(row.index * 7 + 3, 30)} fill="#fff" opacity="0.09" />
          <path d={miniRidge(row.index * 13 + 5, 20)} fill="#000" opacity="0.13" />
        </svg>

        <span className="dl-name">
          <span className="block text-base font-bold leading-tight">
            {row.label}
            {best && (
              <>
                <Icon name="star" duotone className="ml-1 inline h-4 w-4 -mt-1 text-amber-300" />
                <span className="sr-only">{`, ${t`schönster Tag`}`}</span>
              </>
            )}
          </span>{' '}
          <span className="block text-xs tabular-nums text-white/90">{row.dateLabel}</span>
        </span>

        <WeatherIcon icon={row.icon} className={css['dl-icon']} />

        <span className={css['dl-rain']}>
          {prob !== null && prob >= 10 && (
            <span className={css['dl-chance']}>
              <Icon name="drop" className="h-3.5 w-3.5" />
              {percent(prob)}
            </span>
          )}
          {amount && <span>{amount}</span>}
        </span>

        <span className={css['dl-temps']} style={barStyle(row, scale)}>
          <span className={css['dl-low']}>{low !== null ? `${low}°` : '–'}</span>
          <span className={css['dl-track']} aria-hidden="true">
            <span className={css['dl-bar']} />
          </span>
          <span className={css['dl-high']}>{high !== null ? `${high}°` : '–'}</span>
        </span>

        {hasAgreement && (
          <span className="dl-ring" aria-hidden="true">
            {row.agreement !== null && <Ring agreement={row.agreement} />}
          </span>
        )}

        <span className="sr-only">
          {`${row.label}: ${degrees}${spokenPrecip(prob, row.precipitation, 0)}${agreement}`}
        </span>
      </button>

      {mounted && (
        <div id={`simple-day-${row.index}`} ref={details} className={`${css['dl-detail']} wx-card p-4 sm:p-5`}>
          <StillWhenClosed open={open}>{children}</StillWhenClosed>
        </div>
      )}
    </li>
  );
}

interface DetailsProps {
  row: DayRow;
  dailyData: WeatherData;
  /** hours the list calculates with */
  mixed: WeatherData;
  /** hours of the strip in the header */
  hourlyData: WeatherData;
  now: Date;
  tz: string;
  onCertainty?: (dateKey: string) => void;
}

function DayDetails({ row, dailyData, mixed, hourlyData, now, tz, onCertainty }: DetailsProps) {
  const parts = buildDayParts(mixed, row.index, now);
  const wetParts = parts.some((part) => formatPrecipAmount(part.precipitation) !== null);
  const summary = generateDailySummary(dailyData, row.index);
  const dateKey = getDailyDateKey(dailyData, row.index);
  const day = dateKey ? pickDayHours(hourlyData, mixed, dateKey, now) : null;

  return (
    <>
      {summary && <p className="max-w-prose leading-relaxed text-gray-100">{summary}</p>}

      {parts.length > 0 && (
        <ul className="mt-3 grid grid-cols-4 gap-1.5" aria-label={t`Tagesabschnitte`}>
          {parts.map((part) => (
            <li
              key={part.key}
              className={`flex flex-col items-center rounded-2xl bg-white/12 py-2.5 ${part.past ? 'opacity-50' : ''}`}
            >
              <span className="text-xs font-medium text-gray-600 dark:text-gray-300">{part.label}</span>
              <WeatherIcon icon={part.icon} className="my-1 h-11 w-11" />
              <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-white">
                {part.temperature !== null ? `${part.temperature}°` : '–'}
              </span>
              <span className="h-4 text-xs font-semibold tabular-nums text-sky-700 dark:text-sky-300">
                {part.precipProbability !== null && part.precipProbability >= 10 ? percent(part.precipProbability) : ''}
              </span>
              {wetParts && (
                <span className="h-4 whitespace-nowrap text-xs tabular-nums text-sky-700 dark:text-sky-200">
                  {formatPrecipAmount(part.precipitation) ?? ''}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {day && <DayHours data={day.data} hours={day.hours} dayLabel={row.label} />}

      <Facts row={row} tz={tz} />

      {row.agreement !== null && dateKey && onCertainty && (
        <button
          type="button"
          onClick={() => onCertainty(dateKey)}
          className="mt-1.5 flex min-h-13 w-full items-center gap-3 rounded-2xl bg-white/12 px-3 py-2 text-left transition-colors hover:bg-white/20"
        >
          <Ring agreement={row.agreement} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">{t`Wie sicher ist das?`}</span>{' '}
            <span className="block text-xs text-gray-300">
              {t`${getModelAgreementLabel(row.agreement)}, alle Läufe im Diagramm`}
            </span>
          </span>
          <Icon name="caret-right" className="h-4 w-4 text-gray-300" />
        </button>
      )}
    </>
  );
}

function Facts({ row, tz }: { row: DayRow; tz: string }) {
  const prob = row.precipProbability !== null ? Math.round(row.precipProbability) : null;
  return (
    <dl className={`${css['dl-facts']} mt-4 grid grid-cols-2 sm:grid-cols-3 gap-1.5`}>
      {row.sunshineHours !== null && <Fact label={t`Sonnenstunden`} value={t`${oneDecimal(row.sunshineHours)} Std.`} />}
      {row.precipitation !== null && (
        <Fact
          label={t`Niederschlag`}
          value={`${oneDecimal(row.precipitation)} mm`}
          sub={prob !== null ? t`Risiko ${percent(prob)}` : undefined}
        />
      )}
      {row.windSpeedMax !== null && (
        <Fact
          label={t`Wind`}
          value={
            row.windDirection !== null
              ? t`${Math.round(row.windSpeedMax)} km/h aus ${getWindDirection(row.windDirection)}`
              : `${Math.round(row.windSpeedMax)} km/h`
          }
          sub={row.windGustsMax !== null ? t`Böen bis ${Math.round(row.windGustsMax)} km/h` : undefined}
        />
      )}
      {row.uvIndexMax !== null && (
        <Fact label={t`UV-Index`} value={`${Math.round(row.uvIndexMax)} · ${getUvLevel(row.uvIndexMax).label}`} />
      )}
      {row.sunrise && row.sunset && (
        <Fact label={t`Sonne auf / unter`} value={`${formatTime(row.sunrise, tz)} / ${formatTime(row.sunset, tz)}`} />
      )}
    </dl>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl bg-white/12 px-3 py-2.5 min-w-0">
      <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-gray-900 dark:text-white truncate">{value}</dd>
      {sub && <dd className="text-xs text-gray-600 dark:text-gray-300 truncate">{sub}</dd>}
    </div>
  );
}

const RING_R = 14;
const RING_C = 2 * Math.PI * RING_R;

/**
 * A day's consensus score: without its own tap target, because the whole row is already a button.
 * In the expanded day it leads to the chart of all runs.
 */
function Ring({ agreement }: { agreement: number }) {
  const score = Math.round(agreement);
  return (
    <svg viewBox="0 0 36 36" className="h-8 w-8 shrink-0" aria-hidden="true">
      <circle cx="18" cy="18" r="17" fill="#000" opacity="0.28" />
      <circle cx="18" cy="18" r={RING_R} fill="none" strokeWidth="3" stroke="#fff" strokeOpacity="0.2" />
      <circle
        cx="18"
        cy="18"
        r={RING_R}
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
        stroke={getModelAgreementHex(score)}
        strokeDasharray={RING_C}
        strokeDashoffset={RING_C - (score / 100) * RING_C}
        transform="rotate(-90 18 18)"
      />
      <text
        x="18"
        y="18"
        textAnchor="middle"
        dominantBaseline="central"
        fill="#fff"
        className="text-[14px] font-bold tabular-nums"
      >
        {score}
      </text>
    </svg>
  );
}
