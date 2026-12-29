import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { FavoritesService } from '$lib/favoritesService';
import { pushService } from '$lib/pushService';
import { useLoaded } from '$lib/react/useLoaded';
import type { PushPreferences } from '$lib/weather/pushPreferences';
import { usePushDevice } from '$lib/push/usePushDevice';
import { PushHere } from '../push/PushHere';
import { Icon } from '../ui/Icon';
import { IconBadge } from '../ui/IconBadge';
import { PageLink } from '../ui/PageLink';
import { PushPreferencesForm } from './PushPreferencesForm';

/** The report needs a place. Without an answer there is no notice. */
const hasPlace = () =>
  FavoritesService.getFavorites().then(
    (favorites) => favorites.length > 0,
    () => true,
  );

async function load() {
  const [prefs, place] = await Promise.all([pushService.getPreferences(), hasPlace()]);
  if (!prefs) throw new Error(t`Die Einstellungen sind gerade nicht erreichbar.`);
  return { prefs, place };
}

/** What the weather reports, for the whole account. Shown in the weather settings and under "Benachrichtigungen". */
export function WeatherPushForm({ onChange }: { onChange?: (prefs: PushPreferences) => void }) {
  const { data, error } = useLoaded('weather-push', load);
  const [own, setOwn] = useState<PushPreferences | null>(null);
  // Only once the saved values are there, or the form would overwrite them with the defaults
  if (!data) return <p className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">{error ?? t`Wird geladen…`}</p>;
  return (
    <>
      {!data.place && (
        <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-800/50 dark:bg-amber-900/30 dark:text-amber-100">
          {t`Das Wetter meldet sich für deinen Standardort. Merk dir dafür im Wetter zuerst einen Ort.`}
        </p>
      )}
      <PushPreferencesForm
        prefs={own ?? data.prefs}
        onChange={(next) => {
          setOwn(next);
          onChange?.(next);
        }}
      />
    </>
  );
}

export function WeatherPush() {
  const { way, others } = usePushDevice();
  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <IconBadge name="bell" className="bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400" />
        <div className="min-w-0">
          <h3 className="text-lg font-semibold tracking-tight text-gray-800 dark:text-gray-100">{t`Benachrichtigungen`}</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">{t`Bericht, Warnungen, Regen und Pollen`}</p>
        </div>
      </div>
      <PushHere weather className="text-gray-800 dark:text-gray-100" />
      {/* The selection applies to the account: visible as soon as any device gets push */}
      {(way === 'on' || others.length > 0) && <WeatherPushForm />}
      <PageLink
        href="/benachrichtigungen"
        className="mt-3 flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-gray-900 transition hover:bg-gray-50 dark:text-gray-100 dark:hover:bg-gray-800"
      >
        <span className="flex w-6 shrink-0 justify-center" aria-hidden="true">
          <Icon name="moon" className="h-5 w-5 text-indigo-500 dark:text-indigo-300" />
        </span>
        <span className="flex-1">{t`Ruhezeit und andere Geräte`}</span>
        <Icon name="caret-right" className="h-4 w-4 text-gray-500 dark:text-gray-400" />
      </PageLink>
    </div>
  );
}
