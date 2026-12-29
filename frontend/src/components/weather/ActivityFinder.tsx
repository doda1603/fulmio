import { percent } from '$lib/i18n/format';
import { t } from '@lingui/core/macro';
import { useId, useState } from 'react';
import { useStore } from '$lib/react/useStore';
import {
  ACTIVITIES,
  findActivityWindows,
  windowDayLabel,
  windowTimeLabel,
  type ActivityId,
} from '$lib/weather/activityWindows';
import { minuteClock } from '$lib/weather/clock';
import type { WeatherData } from '$lib/weather/types';
import { Icon } from '../ui/Icon';
import { badgeTone } from './ui';
import { WxCardHeader } from './WxCardHeader';

interface Props {
  weatherData: WeatherData;
}

const STORAGE_KEY = 'weather-activity';

function storedActivity(): ActivityId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (ACTIVITIES.some((a) => a.id === raw)) return raw as ActivityId;
  } catch {
    /* without storage, the first activity applies */
  }
  return ACTIVITIES[0].id;
}

function storeActivity(id: ActivityId) {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* not critical */
  }
}

export function ActivityFinder({ weatherData }: Props) {
  const uid = useId();
  const now = useStore(minuteClock);
  const [selectedId, setSelectedId] = useState(storedActivity);

  const activity = ACTIVITIES.find((a) => a.id === selectedId) ?? ACTIVITIES[0];
  const timezone = weatherData.location.timezone;
  const times = findActivityWindows(weatherData, activity, now);
  // The best of the windows (sorted by date) gets the mark
  const bestStart =
    times.length > 1 ? times.reduce((best, w) => (w.score > best.score ? w : best)).start.getTime() : null;

  function select(id: ActivityId) {
    setSelectedId(id);
    storeActivity(id);
  }

  return (
    <section className="wx-card p-4 sm:p-5" aria-labelledby={`${uid}-title`}>
      <WxCardHeader
        icon="person-simple-walk"
        tone={badgeTone.emerald}
        title={t`Wann passt es?`}
        subtitle={t`Die besten Zeiten der nächsten 7 Tage`}
        titleId={`${uid}-title`}
      />

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t`Aktivität wählen`}>
        {ACTIVITIES.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.id === selectedId}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border pl-2.5 pr-3.5 text-sm font-medium transition-colors ${
              option.id === selectedId
                ? 'border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-gray-900'
                : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-gray-200 dark:hover:bg-zinc-700'
            }`}
            onClick={() => select(option.id)}
          >
            <Icon name={option.icon} className="h-[18px] w-[18px]" />
            {option.label}
          </button>
        ))}
      </div>

      {times.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {times.map((time) => {
            const best = time.start.getTime() === bestStart;
            return (
              <li
                key={time.start.getTime()}
                className={`flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 ${
                  best ? 'bg-linear-to-br from-[#0b7d63] to-[#0a5560] shadow-lg shadow-black/20' : 'bg-white/10'
                }`}
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
                    {windowDayLabel(time, now, timezone)}
                    {best && (
                      <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-[#0a5560]">{t`Beste Zeit`}</span>
                    )}
                  </p>
                  <p className="text-sm tabular-nums text-gray-100">{windowTimeLabel(time, timezone)}</p>
                </div>
                <dl className="shrink-0 space-y-0.5 text-right text-sm tabular-nums text-gray-100">
                  <div className="flex items-center justify-end gap-1">
                    <dt>
                      <Icon name="thermometer-simple" className="h-3.5 w-3.5" label={t`Gefühlt`} />
                    </dt>
                    <dd>{Math.round(time.feelsLike)}°</dd>
                  </div>
                  <div className="flex items-center justify-end gap-1">
                    <dt>
                      <Icon name="umbrella-simple" className="h-3.5 w-3.5" label={t`Regenrisiko`} />
                    </dt>
                    <dd>{percent(Math.round(time.rainChance))}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-3 flex items-center gap-2.5 rounded-2xl bg-gray-50 px-3 py-2.5 text-sm text-gray-600 dark:bg-zinc-800/70 dark:text-gray-300">
          <Icon name="cloud-x" className="h-5 w-5 text-gray-400" />
          {t`In den nächsten 7 Tagen passt das Wetter dafür nicht.`}
        </p>
      )}
    </section>
  );
}
