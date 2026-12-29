import { t } from '@lingui/core/macro';
import { percent } from '$lib/i18n/format';
import { useEffect, useState } from 'react';
import { fetchDWDPollen, getDWDLevelInfo, isDWDExclusive, parseDWDValue, type DWDPollenData, dwdPollenName } from '$lib/dwdPollenService';
import type { IconName } from '$lib/icons/glyphs';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { slide, usePresence } from '$lib/react/transitions';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import { AQI_BANDS, getAqiBand } from '$lib/weather/levels';
import { loadPollenSelection, pollenSelection } from '$lib/weather/pollenSelection';
import { isPollenModelSelected, isPollenSelected } from '$lib/weather/pushPreferences';
import { addDaysToDateKey, formatDecimal, getCurrentSlotIndex, getDateKeyInTimezone } from '$lib/weather/utils';
import { getPollenAlertLevel, getPollenTypeName, type WeatherData } from '$lib/weatherService';
import { Icon } from './ui/Icon';
import { IconBadge } from './ui/IconBadge';

interface Props {
  weatherData: WeatherData;
}

type AirQualityData = NonNullable<WeatherData['airQuality']>;
type Series = Float32Array | null | undefined;
type PollenType = 'alder' | 'birch' | 'grass' | 'mugwort' | 'ragweed';

const POLLEN_TYPES: PollenType[] = ['alder', 'birch', 'grass', 'mugwort', 'ragweed'];

const slideDetails = slide(400);

// Helper to get current value
function getVal(arr: Series, index: number): number | null {
  if (!arr || index < 0 || index >= arr.length) return null;
  return arr[index];
}

function pollenSeries(airQuality: AirQualityData, type: PollenType): Series {
  switch (type) {
    case 'alder':
      return airQuality.alderPollen;
    case 'birch':
      return airQuality.birchPollen;
    case 'grass':
      return airQuality.grassPollen;
    case 'mugwort':
      return airQuality.mugwortPollen;
    case 'ragweed':
      return airQuality.ragweedPollen;
  }
}

const POLLEN_BG: Record<string, string> = {
  'text-gray-400': 'bg-gray-200 dark:bg-gray-700',
  'text-green-500': 'bg-green-400',
  'text-emerald-500': 'bg-emerald-400',
  'text-lime-500': 'bg-lime-400',
  'text-yellow-500': 'bg-yellow-400',
  'text-orange-500': 'bg-orange-500',
  'text-red-500': 'bg-red-500',
};

function pollenLevel(type: PollenType, val: number | null) {
  const alert = getPollenAlertLevel(type, val);
  return { ...alert, bgColor: POLLEN_BG[alert.color] || 'bg-gray-200' };
}

/** Average of a calendar day at the location (today + dayIndex) */
function dailyPollenAvg(airQuality: AirQualityData, arr: Series, timeZone: string, now: Date, dayIndex: number): number | null {
  const times = airQuality.time;
  if (!arr || !times?.length) return null;
  const key = addDaysToDateKey(getDateKeyInTimezone(now, timeZone), dayIndex);

  let sum = 0;
  let count = 0;
  for (let i = 0; i < Math.min(times.length, arr.length); i++) {
    if (getDateKeyInTimezone(times[i], timeZone) !== key) continue;
    if (typeof arr[i] === 'number' && !Number.isNaN(arr[i])) {
      sum += arr[i];
      count++;
    }
  }
  return count > 0 ? sum / count : null;
}

/** Trend icon: null without data, otherwise an arrow rising, falling or stable. */
type PollenTrend = { icon: IconName | null; text: string; color: string };

function getPollenTrend(today: number | null, tomorrow: number | null, day3: number | null): PollenTrend {
  if (today === null) return { icon: null, text: t`keine Daten`, color: 'text-gray-400' };
  if (tomorrow === null) return { icon: 'arrow-right', text: t`stabil`, color: 'text-gray-400' };

  const avgFuture = day3 !== null ? (tomorrow + day3) / 2 : tomorrow;
  const change = avgFuture - today;

  // Special handling for transition from 0: only significant if >= 0.5
  let pctChange = 0;
  if (today > 0) {
    pctChange = (change / today) * 100;
  } else if (today === 0) {
    if (avgFuture >= 0.5) {
      pctChange = 100; // Significant increase from none
    } else if (avgFuture > 0) {
      pctChange = 5; // Small increase, treat as minimal
    }
  }

  if (pctChange > 30) return { icon: 'trend-up', text: t`steigend`, color: 'text-orange-500' };
  if (pctChange > 10) return { icon: 'arrow-up-right', text: t`leicht steigend`, color: 'text-yellow-500' };
  if (pctChange < -30) return { icon: 'trend-down', text: t`fallend`, color: 'text-green-500' };
  if (pctChange < -10) return { icon: 'arrow-down-right', text: t`leicht fallend`, color: 'text-lime-500' };
  return { icon: 'arrow-right', text: t`stabil`, color: 'text-gray-500' };
}

/** DWD entries for plants Open-Meteo does not know, those with 0 included (Germany only) */
function dwdEntriesOf(data: DWDPollenData | null, selection: string) {
  if (!data) return [];
  return Object.entries(data.pollen)
    .filter(([key]) => isDWDExclusive(key) && isPollenSelected(selection, key))
    .map(([key, val]) => ({
      key,
      name: dwdPollenName(key) ?? (val.name_de || key),
      today: val.today,
      tomorrow: val.tomorrow,
      dayAfterTo: val.dayafter_to,
    }));
}

type DWDEntry = ReturnType<typeof dwdEntriesOf>[number];

interface PollenValue {
  type: PollenType;
  name: string;
  val: number | null;
}

interface PollenAlert {
  level: number;
  label: string;
  color: string;
  bgColor: string;
  advice: string;
  name: string;
}

function highestAlert(pollen: PollenValue[], dwd: DWDEntry[]): PollenAlert {
  let best: PollenAlert = { level: 0, label: '', color: '', bgColor: '', advice: '', name: '' };
  // Open-Meteo pollen
  for (const p of pollen) {
    const lvl = pollenLevel(p.type, p.val);
    if (lvl.level > best.level) best = { ...lvl, name: p.name };
  }
  // DWD-exclusive pollen
  for (const d of dwd) {
    const info = getDWDLevelInfo(d.today);
    if (info.level > best.level) best = { ...info, advice: '', name: d.name };
  }
  return best;
}

/** Pollen of the DWD for places in Germany. They carry their place, a new one hides the old ones. */
function useDwdPollen(weatherData: WeatherData): DWDPollenData | null {
  const { country, latitude, longitude } = weatherData.location;
  const isGermany = country === 'Germany' || country === 'Deutschland';
  const key = `${latitude},${longitude}`;
  const [answer, setAnswer] = useState<{ key: string; data: DWDPollenData | null } | null>(null);

  // With every refresh of the weather, the service itself keeps the answer for half an hour
  useEffect(() => {
    if (!isGermany || !latitude) return;
    let current = true;
    const receive = (data: DWDPollenData | null) => {
      if (current) setAnswer({ key, data });
    };
    fetchDWDPollen(latitude, longitude).then(
      (result) => receive(result?.available && result.data ? result.data : null),
      () => receive(null),
    );
    return () => {
      current = false;
    };
  }, [weatherData, isGermany, key, latitude, longitude]);

  return isGermany && answer?.key === key ? answer.data : null;
}

export function AirQuality({ weatherData }: Props) {
  useEffect(() => {
    void loadPollenSelection();
  }, []);
  const dwdData = useDwdPollen(weatherData);
  // Stays open while a new place has no air quality yet
  const [isExpanded, setIsExpanded] = useState(false);

  if (!weatherData.airQuality) {
    return (
      <div className="flex items-center gap-3 mb-6 wx-card px-4 py-3 sm:px-5" role="status">
        <Icon name="leaf" className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {t`Luftqualitätsdaten werden geladen oder sind gerade nicht verfügbar.`}
        </p>
      </div>
    );
  }
  return (
    <AirQualityCard
      airQuality={weatherData.airQuality}
      timeZone={weatherData.location.timezone}
      dwdData={dwdData}
      isExpanded={isExpanded}
      onToggle={() => setIsExpanded(!isExpanded)}
    />
  );
}

interface CardProps {
  airQuality: AirQualityData;
  timeZone: string;
  dwdData: DWDPollenData | null;
  isExpanded: boolean;
  onToggle: () => void;
}

function AirQualityCard({ airQuality, timeZone, dwdData, isExpanded, onToggle }: CardProps) {
  const now = useStore(minuteClock);
  const selection = useStore(pollenSelection);
  const [mounted, details] = usePresence(isExpanded, slideDetails);

  // Current hour slot (last hour <= now), same rule as hero and hourly list
  const hour = Math.max(0, getCurrentSlotIndex(airQuality.time, now));
  const aqi = getVal(airQuality.europeanAQI, hour);
  const pm10 = getVal(airQuality.pm10, hour);
  const pm25 = getVal(airQuality.pm2_5, hour);

  const selectedTypes = POLLEN_TYPES.filter((type) => isPollenModelSelected(selection, type));
  const pollenNow = selectedTypes.map(
    (type): PollenValue => ({ type, name: getPollenTypeName(type), val: getVal(pollenSeries(airQuality, type), hour) }),
  );
  const pollenData = pollenNow.filter((p) => p.val !== null && p.val > 0);

  // All DWD entries (including those with 0) are for the trend section, the list shows what flies today
  const dwdAllEntries = dwdEntriesOf(dwdData, selection);
  const dwdEntries = dwdAllEntries.filter((e) => parseDWDValue(e.today) >= 0.5);

  const highest = highestAlert(pollenData, dwdEntries);

  // 3-Day Pollen Trend
  const pollenTrends = pollenNow
    .filter((p) => p.val !== null)
    .map(({ type, name, val: today }) => {
      const arr = pollenSeries(airQuality, type);
      const tomorrow = dailyPollenAvg(airQuality, arr, timeZone, now, 1);
      const day3 = dailyPollenAvg(airQuality, arr, timeZone, now, 2);
      return { type, name, today, tomorrow, day3, trend: getPollenTrend(today, tomorrow, day3) };
    });
  const dwdTrends = dwdAllEntries.map((e) => {
    const today = parseDWDValue(e.today);
    const tomorrow = parseDWDValue(e.tomorrow);
    const day3 = parseDWDValue(e.dayAfterTo);
    return { key: e.key, name: e.name, color: getDWDLevelInfo(e.today).color, today, tomorrow, day3, trend: getPollenTrend(today, tomorrow, day3) };
  });

  return (
    <div className="wx-card mb-6 transition-colors duration-200 overflow-hidden">
      {/* Header / summary (always visible) */}
      <button
        type="button"
        className="w-full flex items-center justify-between gap-3 p-4 sm:p-5 hover:bg-gray-50/80 dark:hover:bg-zinc-800/50 transition-colors text-left"
        onClick={onToggle}
        aria-expanded={isExpanded}
        aria-controls="air-quality-details"
      >
        <div className="flex items-center gap-3 sm:gap-4 flex-1 min-w-0">
          <IconBadge name="leaf" className="bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400" />
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-semibold tracking-tight text-gray-800 dark:text-gray-100">{t`Luftqualität & Pollen`}</h2>

            {!isExpanded && (
              <>
                <div className="mt-1.5 flex items-center gap-2.5">
                  <AqiPill aqi={aqi} className="px-2" />
                  <div className="flex-1 min-w-[3rem] max-w-40">
                    <AqiScale aqi={aqi} size="sm" />
                  </div>
                </div>
                {highest.level >= 2 && (
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400 truncate">
                    {t`Pollen:`}{' '}
                    <span className={`font-medium ${highest.color}`}>
                      {highest.name} {highest.label.toLowerCase()}
                    </span>
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-400" aria-hidden="true">
          <Icon name="caret-down" className={`h-5 w-5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
        </span>
        <span className="sr-only">{isExpanded ? t`Details ausblenden` : t`Details anzeigen`}</span>
      </button>

      {/* Details (expandable) */}
      {mounted && (
        <div
          id="air-quality-details"
          className="px-4 pb-4 sm:px-5 sm:pb-5 border-t border-gray-100 dark:border-white/5"
          ref={details}
        >
          <StillWhenClosed open={isExpanded}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8 mt-4 sm:mt-5">
              {/* Air quality */}
              <section aria-labelledby="aq-heading">
                <div className="flex items-center justify-between gap-3">
                  <h3 id="aq-heading" className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    {t`Luftqualität`}{' '}<span className="font-normal text-gray-500 dark:text-gray-400">(EAQI)</span>
                  </h3>
                  <AqiPill aqi={aqi} className="px-2.5" />
                </div>

                <div className="mt-4 px-1">
                  <AqiScale aqi={aqi} size="lg" />
                  <div className="relative mt-1.5 h-3.5 text-xs tabular-nums text-gray-400 dark:text-gray-500" aria-hidden="true">
                    <span className="absolute left-0">0</span>
                    {[20, 40, 60, 80, 100].map((tick) => (
                      <span key={tick} className="absolute -translate-x-1/2" style={{ left: `${tick / 1.2}%` }}>
                        {tick}
                      </span>
                    ))}
                  </div>
                  <div className="mt-0.5 flex justify-between text-xs text-gray-500 dark:text-gray-400">
                    <span>{t`gut`}</span>
                    <span>{t`extrem schlecht`}</span>
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-2 mt-4">
                  <FineDust label={t`Feinstaub PM10`} value={pm10} />
                  <FineDust label={t`Feinstaub PM2,5`} value={pm25} />
                </dl>
              </section>

              {/* Pollen */}
              <section aria-labelledby="pollen-heading">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 id="pollen-heading" className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    {t`Pollenbelastung`}
                  </h3>
                  {highest.level >= 2 && (
                    <span className={`min-w-0 truncate text-xs px-2.5 py-0.5 rounded-full ${highest.bgColor} text-gray-900 font-semibold`}>
                      {highest.name}: {highest.label}
                    </span>
                  )}
                </div>

                {/* Allergy tip */}
                {highest.level >= 2 && highest.advice && (
                  <div
                    className={`mb-3 p-2.5 rounded-xl text-xs ${
                      highest.level >= 3
                        ? 'bg-orange-50 dark:bg-orange-900/20 text-orange-800 dark:text-orange-200 border border-orange-200 dark:border-orange-800/30'
                        : 'bg-yellow-50 dark:bg-yellow-900/20 text-yellow-800 dark:text-yellow-200 border border-yellow-200 dark:border-yellow-800/30'
                    }`}
                  >
                    <span className="font-medium">
                      <Icon name="lightbulb" className="mr-1 inline-block h-3.5 w-3.5 align-[-0.15em]" />
                      {t`Tipp:`}
                    </span>{' '}
                    {highest.advice}
                  </div>
                )}

                {/* Without bullets VoiceOver no longer announces a list, the role brings it back */}
                {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
                <ul className="space-y-1" role="list">
                  {pollenData.map((poll) => {
                    const level = pollenLevel(poll.type, poll.val);
                    return (
                      <PollenRow
                        key={poll.type}
                        name={poll.name}
                        percent={Math.min((poll.val || 0) * 2, 100)}
                        level={level}
                        amount={t`${poll.val !== null ? formatDecimal(poll.val, 1) : '–'} Körner/m³`}
                      />
                    );
                  })}
                  {dwdEntries.map((dwd) => (
                    <PollenRow
                      key={dwd.key}
                      name={dwd.name}
                      fromDwd
                      percent={Math.min(parseDWDValue(dwd.today) * 33.3, 100)}
                      level={getDWDLevelInfo(dwd.today)}
                      amount={t`Index ${formatDecimal(parseDWDValue(dwd.today), 1)} / 3`}
                    />
                  ))}
                  {pollenData.length === 0 && dwdEntries.length === 0 && (
                    <li className="flex items-center gap-2 py-2 text-sm text-gray-500 dark:text-gray-400">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 flex-shrink-0" aria-hidden="true" />
                      <span>{t`Aktuell keine Pollenbelastung`}</span>
                    </li>
                  )}
                </ul>

                {/* 3-day trend */}
                {(pollenTrends.length > 0 || dwdTrends.length > 0) && (
                  <div className="mt-4 pt-3 border-t border-gray-100 dark:border-white/5">
                    <h4 className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2 uppercase tracking-wider">{t`3-Tage-Trend`}</h4>
                    {/* Column headers */}
                    <div className="flex items-center text-xs text-gray-500 dark:text-gray-400 mb-1 px-2" aria-hidden="true">
                      <span className="w-[4.75rem] sm:w-24 shrink-0" />
                      <div className="flex-1 grid grid-cols-3 text-center">
                        <span>{t`Heute`}</span>
                        <span>{t`Morgen`}</span>
                        <span>{t`Überm.`}</span>
                      </div>
                      <span className="w-[5.5rem] shrink-0" />
                    </div>
                    <div className="space-y-1">
                      {pollenTrends.map((pollen) => (
                        <TrendRow key={pollen.type} {...pollen} color={pollenLevel(pollen.type, pollen.today).color} />
                      ))}
                      {dwdTrends.map(({ key, ...dwd }) => (
                        <TrendRow key={key} {...dwd} fromDwd />
                      ))}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                      {dwdTrends.length > 0 ? t`Open-Meteo in Körnern pro m³ Luft, DWD als Index 0–3.` : t`Open-Meteo in Körnern pro m³ Luft.`}
                    </p>
                  </div>
                )}
              </section>
            </div>
          </StillWhenClosed>
        </div>
      )}
    </div>
  );
}

/** Index and what it means, in the colour of its band */
function AqiPill({ aqi, className }: { aqi: number | null; className: string }) {
  const band = getAqiBand(aqi);
  const colors = band ? `${band.color} ${band.text}` : 'bg-gray-200 dark:bg-zinc-700 text-gray-700 dark:text-gray-200';
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full py-0.5 text-xs font-semibold tabular-nums ${className} ${colors}`}>
      <span className="font-bold">{aqi !== null ? Math.round(aqi) : '–'}</span>
      <span>{band?.label ?? t`Keine Daten`}</span>
    </span>
  );
}

function AqiScale({ aqi, size }: { aqi: number | null; size: 'sm' | 'lg' }) {
  // EAQI ranges: 0-20 Good, 20-40 Fair, 40-60 Moderate, 60-80 Poor, 80-100 Very Poor, >100 Extremely Poor
  const percent = Math.min(Math.max(aqi || 0, 0), 120) / 1.2; // Scale 0-120 to 0-100% position
  return (
    <div className={`relative ${size === 'lg' ? 'h-3' : 'h-2'}`} aria-hidden="true">
      <div className="absolute inset-0 flex gap-0.5 overflow-hidden rounded-full">
        {AQI_BANDS.map((band) => (
          <span key={band.label} className={`flex-1 ${band.color}`} />
        ))}
      </div>
      {aqi !== null && (
        <span
          className={`aq-marker absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow ring-2 ring-gray-800 dark:ring-white transition-all duration-500 ${
            size === 'lg' ? 'h-5 w-5' : 'h-3.5 w-3.5'
          }`}
          style={{ left: `${percent}%` }}
        />
      )}
    </div>
  );
}

function FineDust({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="aq-tile bg-gray-50 dark:bg-zinc-800/80 px-3 py-2.5 rounded-2xl">
      <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-base font-semibold tabular-nums text-gray-800 dark:text-gray-100">
        {value !== null ? Math.round(value) : '–'} <span className="text-xs font-normal text-gray-500 dark:text-gray-400">µg/m³</span>
      </dd>
    </div>
  );
}

function PlantName({ name, fromDwd }: { name: string; fromDwd: boolean }) {
  return (
    <span className="w-[4.75rem] sm:w-24 shrink-0 truncate text-xs font-medium text-gray-700 dark:text-gray-300">
      {name}
      {fromDwd && <span className="ml-1 text-xs font-normal text-blue-500 dark:text-blue-400">DWD</span>}
    </span>
  );
}

interface PollenRowProps {
  name: string;
  fromDwd?: boolean;
  /** Length of the bar */
  percent: number;
  level: { label: string; color: string; bgColor: string };
  amount: string;
}

function PollenRow({ name, fromDwd = false, percent, level, amount }: PollenRowProps) {
  return (
    <li className="flex items-center gap-2.5 py-1">
      <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${level.bgColor}`} aria-hidden="true" />
      <PlantName name={name} fromDwd={fromDwd} />
      <div className="flex-1 min-w-0 h-1.5 bg-gray-100 dark:bg-zinc-700 rounded-full overflow-hidden" aria-hidden="true">
        <div className={`h-full rounded-full ${level.bgColor} transition-all duration-500`} style={{ width: `${percent}%` }} />
      </div>
      <span className="w-[5.5rem] shrink-0 text-right leading-tight">
        <span className={`block text-xs font-semibold ${level.color}`}>{level.label}</span>
        <span className="block text-xs tabular-nums text-gray-500 dark:text-gray-400">{amount}</span>
      </span>
    </li>
  );
}

interface TrendRowProps {
  name: string;
  fromDwd?: boolean;
  /** Colour of today's level */
  color: string;
  today: number | null;
  tomorrow: number | null;
  day3: number | null;
  trend: PollenTrend;
}

const orDash = (value: number | null) => (value !== null ? formatDecimal(value, 1) : '–');

function TrendRow({ name, fromDwd = false, color, today, tomorrow, day3, trend }: TrendRowProps) {
  return (
    <div
      className={`aq-tile flex items-center rounded-xl px-2 py-1.5 ${fromDwd ? 'bg-blue-50/60 dark:bg-blue-900/10' : 'bg-gray-50 dark:bg-zinc-800/50'}`}
    >
      <PlantName name={name} fromDwd={fromDwd} />
      <div className="flex-1 grid grid-cols-3 text-center text-xs tabular-nums">
        <span className={`font-semibold ${color}`}>{orDash(today)}</span>
        <span className="text-gray-600 dark:text-gray-300">{orDash(tomorrow)}</span>
        <span className="text-gray-600 dark:text-gray-300">{orDash(day3)}</span>
      </div>
      <span className={`w-[5.5rem] shrink-0 inline-flex items-center justify-end gap-1 text-right text-xs font-medium ${trend.color}`}>
        {trend.icon && <Icon name={trend.icon} className="h-3.5 w-3.5" />}
        <span className="min-w-0 truncate">{trend.text}</span>
      </span>
    </div>
  );
}
