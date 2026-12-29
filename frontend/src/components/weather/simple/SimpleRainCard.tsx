import { t } from '@lingui/core/macro';
import { capitalize } from '$lib/i18n/format';
import { useState } from 'react';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { slide, usePresence } from '$lib/react/transitions';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import type { PrecipFamily } from '$lib/weather/precipKind';
import {
  isPrecipAround,
  motionSentence,
  precipMotionAt,
  rainCountdown,
  type PrecipMotion,
  type RainCountdown,
} from '$lib/weather/precipMotion';
import { buildPrecipOutlook, type PrecipOutlook } from '$lib/weather/precipOutlook';
import type { WeatherData } from '$lib/weather/types';
import { getNowHourIndex } from '$lib/weather/virtualCurrent';
import { Minutely15Forecast } from '../../Minutely15Forecast';
import { Icon } from '../../ui/Icon';
import { IconBadge } from '../../ui/IconBadge';
import { NowcastRadarMap } from '../NowcastRadarMap';

interface Props {
  weatherData: WeatherData;
  /** false: the view shows the radar itself (desktop), so button and map are left out here */
  showMapToggle?: boolean;
}

// Ring: when the rain arrives or stops, as long as the radar knows
const RING_C = 2 * Math.PI * 23;

// Color by type, shade by intensity (light, moderate, heavy, intense)
const BAR_SHADES: Record<PrecipFamily, [string, string, string, string]> = {
  liquid: ['bg-sky-300 dark:bg-sky-400', 'bg-sky-500', 'bg-blue-600', 'bg-indigo-700 dark:bg-indigo-400'],
  sleet: ['bg-violet-300', 'bg-violet-400', 'bg-violet-500', 'bg-violet-600 dark:bg-violet-400'],
  snow: [
    'bg-slate-300 dark:bg-slate-200',
    'bg-slate-400 dark:bg-slate-100',
    'bg-slate-500 dark:bg-white',
    'bg-slate-600 dark:bg-white',
  ],
  freezing: ['bg-pink-300', 'bg-pink-400', 'bg-pink-500', 'bg-pink-600 dark:bg-pink-400'],
  thunder: ['bg-amber-300', 'bg-amber-400', 'bg-amber-500', 'bg-amber-600 dark:bg-amber-400'],
};
const LEGEND: { kind: PrecipFamily; label: string; dot: string }[] = [
  { kind: 'liquid', label: t`Regen`, dot: 'bg-sky-500' },
  { kind: 'sleet', label: t`Schneeregen`, dot: 'bg-violet-400' },
  { kind: 'snow', label: t`Schnee`, dot: 'bg-slate-400 dark:bg-slate-100' },
  { kind: 'freezing', label: t`Gefrierender Regen`, dot: 'bg-pink-400' },
  { kind: 'thunder', label: t`Gewitter`, dot: 'bg-amber-400' },
];

const slideQuarters = slide(260);

const isWet = (rate: number) => Number.isFinite(rate) && rate >= 0.1;

function barClass(rate: number, kind: PrecipFamily | null): string {
  if (!isWet(rate)) return 'bg-gray-200 dark:bg-zinc-700';
  const shades = BAR_SHADES[kind ?? 'liquid'];
  if (rate < 1) return shades[0];
  if (rate < 2.5) return shades[1];
  if (rate < 5) return shades[2];
  return shades[3];
}

function barPct(rate: number, maxRate: number): number {
  if (!isWet(rate)) return 8;
  return Math.max(18, Math.round((rate / maxRate) * 100));
}

/** Legend only if not exclusively rain is falling */
function legendFor(kinds: readonly (PrecipFamily | null)[]) {
  const present = new Set(kinds.filter((k): k is PrecipFamily => k !== null));
  if (present.size === 0 || (present.size === 1 && present.has('liquid'))) return [];
  return LEGEND.filter((entry) => present.has(entry.kind));
}

export function SimpleRainCard({ weatherData, showMapToggle = true }: Props) {
  const now = useStore(minuteClock);
  // The map loads MapLibre and radar images, so only on request
  const [showMap, setShowMap] = useState(false);
  // The next six hours in quarter hours, also only on request
  const [showQuarters, setShowQuarters] = useState(false);
  const hasQuarters = (weatherData.minutely15?.time?.length ?? 0) > 0;

  const outlook = buildPrecipOutlook(weatherData, now.getTime());
  const radarSteps = weatherData.nowcastSteps ?? [];
  const hasRadar = radarSteps.length > 0;
  // Completely dry: the sentence is enough, an empty row of bars says nothing
  const anyRain = (outlook?.steps ?? []).some((s) => isWet(s.rateMmH));

  const countdown = rainCountdown(weatherData.precipInsight, now);
  // Direction of movement only if precipitation is nearby
  const motionNow = precipMotionAt(weatherData, getNowHourIndex(weatherData, now));
  const motion = motionNow && (isPrecipAround(weatherData.precipInsight) || anyRain) ? motionNow : null;

  const { latitude, longitude } = weatherData.location;

  if (!outlook) return null;
  return (
    <div className="flex h-full flex-col gap-4 sm:gap-5">
      <section className="wx-card flex-1 p-4 sm:p-5" aria-labelledby="simple-rain-title">
        <div className="flex items-start gap-3">
          {countdown ? (
            <CountdownRing countdown={countdown} />
          ) : (
            <IconBadge name={outlook.icon} className="bg-sky-50 text-sky-600 dark:bg-sky-900/30 dark:text-sky-300" />
          )}
          <div className="flex-1 min-w-0">
            <h2
              id="simple-rain-title"
              className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400"
            >
              {t`${capitalize(outlook.noun ?? t`Niederschlag`)} · nächste 2 Stunden`}
            </h2>
            <p className="mt-0.5 text-base font-semibold leading-snug text-gray-900 dark:text-white">{outlook.label}</p>
            {motion && <Motion motion={motion} />}
          </div>
        </div>

        {anyRain && <RainBars steps={outlook.steps} kinds={outlook.kinds} />}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {hasQuarters && (
            <button
              type="button"
              onClick={() => setShowQuarters(!showQuarters)}
              aria-expanded={showQuarters}
              aria-controls="simple-rain-quarters"
              className={`min-h-11 shrink-0 inline-flex items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white transition-colors ${
                showQuarters ? 'bg-white/20' : 'bg-white/12 hover:bg-white/20'
              }`}
            >
              <Icon name="timer" className="h-4 w-4" />
              {t`Alle 15 Minuten`}
              <Icon name="caret-down" className={`h-3.5 w-3.5 transition-transform ${showQuarters ? 'rotate-180' : ''}`} />
            </button>
          )}
          {hasRadar && showMapToggle && (
            <button
              type="button"
              onClick={() => setShowMap(!showMap)}
              aria-expanded={showMap}
              className={`min-h-11 shrink-0 inline-flex items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors ${
                showMap
                  ? 'bg-gray-100 dark:bg-zinc-800 text-gray-800 dark:text-gray-100'
                  : 'bg-sky-600 hover:bg-sky-700 text-white'
              }`}
            >
              <Icon name="map-trifold" className="h-4 w-4" />
              {showMap ? t`Karte ausblenden` : t`Radarkarte`}
            </button>
          )}
          <p className="ml-auto text-xs text-gray-500 dark:text-gray-400">
            {hasRadar ? t`Quelle: DWD-Regenradar` : t`Quelle: Wettermodell`}
          </p>
        </div>

        <Quarters open={showQuarters && hasQuarters} weatherData={weatherData} />
      </section>

      {showMap && hasRadar && showMapToggle && (
        <div>
          <NowcastRadarMap
            key={`${latitude.toFixed(3)},${longitude.toFixed(3)}`}
            lat={latitude}
            lon={longitude}
            steps={radarSteps}
            motion={motionNow}
          />
        </div>
      )}
    </div>
  );
}

function CountdownRing({ countdown }: { countdown: RainCountdown }) {
  return (
    <div className="relative h-14 w-14 shrink-0" aria-hidden="true">
      <svg viewBox="0 0 56 56" className="h-14 w-14 -rotate-90">
        <circle cx="28" cy="28" r="23" fill="none" strokeWidth="5" className="stroke-sky-100 dark:stroke-sky-900/60" />
        <circle
          cx="28"
          cy="28"
          r="23"
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          className="stroke-sky-500 transition-[stroke-dasharray] duration-700"
          strokeDasharray={`${(RING_C * countdown.progress).toFixed(1)} ${RING_C.toFixed(1)}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        {countdown.minutes !== null ? (
          <>
            <span className="text-base font-bold tabular-nums text-gray-900 dark:text-white">{countdown.minutes}</span>
            <span className="mt-0.5 text-xs font-semibold text-gray-500 dark:text-gray-400">{t`Min`}</span>
          </>
        ) : (
          <span className="text-xs font-bold text-sky-700 dark:text-sky-300">{t`jetzt`}</span>
        )}
      </div>
    </div>
  );
}

function Motion({ motion }: { motion: PrecipMotion }) {
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-gray-700 dark:text-gray-200">
      <svg
        className="h-4 w-4 shrink-0 text-sky-600 transition-transform duration-500 dark:text-sky-400"
        style={{ transform: `rotate(${motion.headingDeg}deg)` }}
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M12 2l7 19-7-4-7 4 7-19z" />
      </svg>
      <span>
        {motionSentence(motion)} · {motion.speedKmh} km/h
      </span>
      <span className="text-xs text-gray-500 dark:text-gray-400">
        ({motion.source === 'cell' ? t`Gewitterzelle` : t`Höhenwind`})
      </span>
    </p>
  );
}

function RainBars({ steps, kinds }: Pick<PrecipOutlook, 'steps' | 'kinds'>) {
  const maxRate = Math.max(2, ...steps.map((s) => (Number.isFinite(s.rateMmH) ? s.rateMmH : 0)));
  const legend = legendFor(kinds);
  return (
    <div className="mt-3" aria-hidden="true">
      <div className="flex items-end gap-px h-12">
        {steps.map((step, i) => (
          <div
            key={step.time.getTime()}
            className={`flex-1 min-w-0 rounded-t-sm ${barClass(step.rateMmH, kinds[i] ?? null)}`}
            style={{ height: `${barPct(step.rateMmH, maxRate)}%` }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs font-medium tabular-nums text-gray-500 dark:text-gray-400">
        <span>{t`jetzt`}</span>
        <span>{t`+1 Std.`}</span>
        <span>{t`+2 Std.`}</span>
      </div>
      {legend.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
          {legend.map((entry) => (
            <span key={entry.kind} className="inline-flex items-center gap-1.5">
              <span className={`h-2.5 w-2.5 rounded-full ${entry.dot}`} />
              {entry.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Quarters({ open, weatherData }: { open: boolean; weatherData: WeatherData }) {
  const [mounted, box] = usePresence(open, slideQuarters);
  if (!mounted) return null;
  return (
    <div id="simple-rain-quarters" ref={box}>
      <StillWhenClosed open={open}>
        <Minutely15Forecast weatherData={weatherData} />
      </StillWhenClosed>
    </div>
  );
}
