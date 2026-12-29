import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { loadClimateBaseline, type ClimateBaseline } from '$lib/weather/climateBaseline';
import { ENSEMBLE_FETCH_DAYS, getSharedEnsembleRequest, WeatherService, type EnsembleData } from '$lib/weatherService';
import css from './EnsembleChartSection.module.css';
import { EnsemblePlume } from './EnsemblePlume';
import { Icon } from './ui/Icon';

interface Props {
  lat: number;
  lon: number;
  timeZone?: string;
  /** Marked day (YYYY-MM-DD), the one tapped in the daily list */
  dayKey?: string | null;
}

async function loadEnsemble(lat: number, lon: number): Promise<EnsembleData | null> {
  try {
    // Full range of the run (15 days), as in the ECMWF plume charts
    const { model, days } = getSharedEnsembleRequest(ENSEMBLE_FETCH_DAYS);
    return await WeatherService.fetchEnsembleData(lat, lon, model, { days });
  } catch (e) {
    console.error('Failed to load ensemble data:', e);
    return null;
  }
}

/** Used inside WeatherCollapsibleSection, which brings card and title */
export function EnsembleChartSection({ lat, lon, timeZone, dayKey = null }: Props) {
  // Every result carries its place, so a new place hides the old chart by itself
  const placeKey = `${lat},${lon}`;

  // Normal 1991-2020 on its own: the chart does not wait for it, without it the line is missing
  const [climateSource, setClimateSource] = useState<{ key: string; climate: ClimateBaseline | null } | null>(null);
  const climate = climateSource?.key === placeKey ? climateSource.climate : null;

  useEffect(() => {
    let cancelled = false;
    void loadClimateBaseline(lat, lon).then((loaded) => {
      if (!cancelled) setClimateSource({ key: placeKey, climate: loaded });
    });
    return () => {
      cancelled = true;
    };
  }, [placeKey, lat, lon]);

  const [attempt, setAttempt] = useState(0);
  const requestKey = `${placeKey}#${attempt}`;
  /** Answer to the last request, `data` is null if it failed */
  const [result, setResult] = useState<{ key: string; data: EnsembleData | null } | null>(null);
  const answer = result?.key === requestKey ? result : null;

  useEffect(() => {
    let cancelled = false;
    void loadEnsemble(lat, lon).then((data) => {
      if (!cancelled) setResult({ key: requestKey, data });
    });
    return () => {
      cancelled = true;
    };
  }, [requestKey, lat, lon]);

  const plume = answer?.data?.plume;

  return (
    <div className="pt-3">
      <p className="mb-3 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
        {t`Jede dünne Linie ist eine Rechnung des europäischen Modells mit leicht veränderten Startwerten. Eng beieinander heißt recht sicher, weit auseinander unsicher. Gestrichelt: was hier 1991 bis 2020 üblich war.`}
      </p>

      {!answer ? (
        <Loading />
      ) : !answer.data ? (
        <Failed onRetry={() => setAttempt((last) => last + 1)} />
      ) : plume && plume.temperature.length > 0 && plume.time.length > 1 ? (
        <EnsemblePlume data={plume} timeZone={timeZone} dayKey={dayKey} climate={climate} />
      ) : (
        <NoRuns />
      )}
    </div>
  );
}

function Loading() {
  return (
    <div className="rounded-[1.25rem] bg-gray-50 p-4 dark:bg-zinc-800/60" aria-busy="true" aria-live="polite">
      <div className={`${css['ens-skeleton']} relative h-56 overflow-hidden rounded-[0.9rem]`}>
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 300 120" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0,70 C40,60 70,40 110,52 S180,90 220,60 S280,40 300,46" className={css['ens-skel-line']} fill="none" strokeWidth="2" />
          <path d="M0,74 C40,66 70,52 110,62 S180,104 220,80 S280,70 300,80" className={css['ens-skel-line']} fill="none" strokeWidth="1" opacity="0.6" />
          <path d="M0,66 C40,54 70,30 110,40 S180,74 220,40 S280,18 300,20" className={css['ens-skel-line']} fill="none" strokeWidth="1" opacity="0.6" />
        </svg>
      </div>
      <p className="mt-3 text-center text-sm text-gray-500 dark:text-gray-400">
        <span className="animate-pulse">{t`Ensemble-Läufe werden geladen …`}</span>
      </p>
    </div>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      className="flex flex-col items-start gap-3 rounded-[1.25rem] bg-red-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:bg-red-500/10"
      role="alert"
    >
      <div className="flex items-start gap-3">
        <Icon name="warning" className="h-5 w-5 text-red-600 dark:text-red-400" />
        <div>
          <p className="text-sm font-semibold text-red-700 dark:text-red-300">{t`Die Ensemble-Daten konnten nicht geladen werden.`}</p>
          <p className="mt-0.5 text-xs text-red-700/80 dark:text-red-300/80">{t`Der Dienst ist vielleicht kurz nicht erreichbar.`}</p>
        </div>
      </div>
      <button
        type="button"
        className="min-h-11 shrink-0 rounded-full bg-white px-4 text-sm font-semibold text-red-700 shadow-sm ring-1 ring-red-200 hover:bg-red-100 dark:bg-zinc-800 dark:text-red-300 dark:ring-red-500/30 dark:hover:bg-zinc-700"
        onClick={onRetry}
      >
        {t`Erneut versuchen`}
      </button>
    </div>
  );
}

function NoRuns() {
  return (
    <div className="flex items-start gap-3 rounded-[1.25rem] bg-gray-50 p-4 dark:bg-zinc-800/60">
      <Icon name="tray" className="h-5 w-5 text-gray-500 dark:text-gray-400" />
      <div>
        <p className="text-sm font-semibold text-gray-700 dark:text-gray-200">{t`Für diesen Ort gibt es keine Ensemble-Läufe.`}</p>
        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          {t`Das ECMWF-Ensemble liefert hier gerade keine Temperaturverläufe.`}
        </p>
      </div>
    </div>
  );
}
