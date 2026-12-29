import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import type { WeatherSession } from '$lib/weather/weatherSession';
import type { WorldStage } from '$lib/weather/world/stage';
import { Icon } from '../ui/Icon';
import { WorldSky } from './world/WorldSky';

/** Loading state: the landscape for the time of day is already there, the values are still missing */
export function WeatherLoading({ stage }: { stage: WorldStage }) {
  return (
    <>
      <WorldSky stage={stage} />
      <div className="wx-wait" role="status" aria-busy="true">
        <p className="flex items-center gap-3 text-lg font-semibold text-white">
          <Icon name="arrows-clockwise" className="h-5 w-5 animate-spin" />
          {t`Lade Wetterdaten…`}
        </p>
        <div className="mt-6 flex gap-3 overflow-hidden" aria-hidden="true">
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="h-40 w-14 shrink-0 animate-pulse rounded-3xl bg-white/12" style={{ animationDelay: `${i * 90}ms` }} />
          ))}
        </div>
      </div>
    </>
  );
}

const PRIMARY =
  'inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors';
const SECONDARY =
  'inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-zinc-800 hover:bg-gray-50 dark:hover:bg-zinc-700 disabled:opacity-60 text-gray-800 dark:text-gray-100 text-sm font-semibold transition-colors';

interface EmptyProps {
  stage: WorldStage;
  session: WeatherSession;
  gpsLoading: boolean;
}

/** Error without any data. Besides retrying, other ways to get weather data are right there. */
export function WeatherFailed({ stage, session, gpsLoading, message, startupFailed, loading }: EmptyProps & { message: string; startupFailed: boolean; loading: boolean }) {
  return (
    <>
      <WorldSky stage={stage} />
      <div className="wx-solid max-w-lg mx-auto mt-[16svh] wx-card p-6 sm:p-8 text-center" role="alert">
        <RoundIcon tone="bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400">
          <Icon name="cloud-warning" duotone className="h-7 w-7" />
        </RoundIcon>
        <h2 className="text-lg font-semibold tracking-tight text-gray-800 dark:text-gray-100">{t`Fehler beim Laden`}</h2>
        <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-300">{message}</p>
        <div className="mt-5 flex flex-col sm:flex-row sm:flex-wrap sm:justify-center gap-2.5">
          <button
            type="button"
            onClick={() => void (startupFailed ? session.retryStart() : session.refreshCurrent({ force: true }))}
            disabled={loading || gpsLoading}
            className={PRIMARY}
          >
            <Icon name="arrows-clockwise" className="h-4 w-4" />
            {t`Erneut versuchen`}
          </button>
          <button type="button" onClick={session.openSearch} className={SECONDARY}>
            <Icon name="magnifying-glass" className="h-4 w-4" />
            {t`Ort suchen`}
          </button>
          <GpsButton session={session} loading={gpsLoading} />
        </div>
      </div>
    </>
  );
}

/** Empty state: no favorite yet */
export function WeatherWithoutPlace({ stage, session, gpsLoading }: EmptyProps) {
  return (
    <>
      <WorldSky stage={stage} />
      <div className="wx-solid max-w-lg mx-auto mt-[16svh] wx-card p-6 sm:p-8 text-center">
        <RoundIcon tone="bg-cyan-50 text-cyan-600 dark:bg-cyan-900/30 dark:text-cyan-400">
          <Icon name="map-pin" duotone className="h-7 w-7" />
        </RoundIcon>
        <h2 className="text-lg font-semibold tracking-tight text-gray-800 dark:text-gray-100">{t`Wähle deinen ersten Favoriten`}</h2>
        <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-300">
          {t`Du hast noch keinen Standard-Favoriten. Suche nach deinem Ort und speichere ihn als Favorit, um Wetterdaten zu sehen. Oder aktiviere GPS um deinen aktuellen Standort zu verwenden.`}
        </p>
        <div className="mt-5 flex flex-col sm:flex-row sm:justify-center gap-2.5">
          <button type="button" onClick={session.openSearch} className={PRIMARY}>
            <Icon name="magnifying-glass" className="h-4 w-4" />
            {t`Ort suchen`}
          </button>
          <GpsButton session={session} loading={gpsLoading} />
        </div>
      </div>
    </>
  );
}

function GpsButton({ session, loading }: { session: WeatherSession; loading: boolean }) {
  return (
    <button type="button" onClick={() => void session.activateGps()} disabled={loading} className={SECONDARY}>
      <Icon name="navigation-arrow" className={`h-4 w-4 ${loading ? 'animate-pulse' : ''}`} />
      {loading ? t`Standort wird ermittelt…` : t`Aktuellen Standort verwenden`}
    </button>
  );
}

function RoundIcon({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <div className={`mx-auto mb-4 w-14 h-14 rounded-full flex items-center justify-center ${tone}`} aria-hidden="true">
      {children}
    </div>
  );
}
