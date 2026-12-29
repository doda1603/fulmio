import { t } from '@lingui/core/macro';
import { detectHazards } from '$lib/weather/hazards';
import type { OfficialWeatherWarning } from '$lib/weather/officialWarnings';
import { placeNotices } from '$lib/weather/placeNotices';
import type { WeatherData } from '$lib/weather/types';
import { Icon } from '../ui/Icon';

interface Props {
  /** model with radar, measurements and thunderstorm cells */
  weatherData: WeatherData;
  /** data with the hours the page shows */
  hourlyData: WeatherData;
  officialWarnings: OfficialWeatherWarning[];
}

/** Own notices from radar and forecast, in addition to the official warnings */
export function PlaceNotices({ weatherData, hourlyData, officialWarnings }: Props) {
  const notices = placeNotices(weatherData.hazards ?? [], detectHazards(hourlyData), officialWarnings);

  if (notices.length === 0) return null;
  return (
    <ul className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]" aria-label={t`Hinweise zum Wetter`}>
      {notices.map((notice) => (
        <li key={notice.id} className="wx-card flex items-start gap-3 p-4">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
              notice.level === 'warning' ? 'bg-red-600 text-white' : 'bg-amber-400 text-amber-950'
            }`}
            aria-hidden="true"
          >
            <Icon name={notice.icon || 'warning'} className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold leading-snug text-gray-900 dark:text-white">{notice.title}</p>
            {notice.description && (
              <p className="mt-0.5 text-sm leading-snug text-gray-700 dark:text-gray-200">{notice.description}</p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
