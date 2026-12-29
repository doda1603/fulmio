import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import type { ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import type { IconName } from '$lib/icons/glyphs';
import type { WeatherData } from '$lib/weather/types';
import { BottomSheet, SheetBody, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { ConsensusWeightSettings } from './ConsensusWeightSettings';
import { WeatherPush } from './WeatherPush';
import { WidgetSettings } from './WidgetSettings';

interface ModelOption {
  id: string;
  label: string;
  desc?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  models: ModelOption[];
  selectedModel: string;
  onModelChange: (e: ChangeEvent<HTMLSelectElement>) => void;
  modelCoverageWarning?: string | null;
  location?: WeatherData['location'] | null;
}

function coordinate(value: number, positive: string, negative: string): string {
  const formatted = Math.abs(value).toLocaleString(locale, {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  });
  return `${formatted}° ${value >= 0 ? positive : negative}`;
}

// Weather data in the cache still carries the earlier English labels
const REGION_LABELS: Record<string, string> = { State: t`Bundesstaat`, County: t`Grafschaft` };

function locationRowsOf(location: WeatherData['location'] | null): [label: string, value: string][] {
  if (!location) return [];
  const rows: [string, string][] = [];
  if (location.name) rows.push([t`Ort`, location.name]);
  if (location.region && location.regionType) {
    rows.push([REGION_LABELS[location.regionType] ?? location.regionType, location.region]);
  }
  if (location.country) rows.push([t`Land`, location.country]);
  if (Number.isFinite(location.latitude) && Number.isFinite(location.longitude)) {
    rows.push([t`Koordinaten`, `${coordinate(location.latitude, 'N', 'S')}, ${coordinate(location.longitude, t({ message: 'O', context: 'east' }), 'W')}`]);
  }
  if (typeof location.elevation === 'number' && Number.isFinite(location.elevation)) {
    rows.push([t`Höhe`, t`${Math.round(location.elevation)} m ü. NN`]);
  }
  if (location.timezone) rows.push([t`Zeitzone`, location.timezone]);
  return rows;
}

function Heading({ icon, title }: { icon: IconName; title: string }) {
  return (
    <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-200">
      <Icon name={icon} className="h-4 w-4 text-gray-500 dark:text-gray-400" />
      {title}
    </h3>
  );
}

export function WeatherSettingsSheet({
  open,
  onClose,
  models,
  selectedModel,
  onModelChange,
  modelCoverageWarning = null,
  location = null,
}: Props) {
  const selectedModelInfo = models.find((m) => m.id === selectedModel) ?? null;
  const locationRows = locationRowsOf(location);

  // At <body>: the frame of the weather page is a stacking context (`isolate`), in there
  // the sheet would stay below the bottom navigation.
  return createPortal(
    <div>
      <BottomSheet open={open} onClose={onClose} size="lg" panelClass="font-weather">
        <SheetHeader title={t`Einstellungen`} />
        <SheetBody>
          <div className="space-y-6 pb-2">
            <section>
              <label htmlFor="weather-model-select">
                <Heading icon="stack" title={t`Wettermodell`} />
              </label>
              <select
                id="weather-model-select"
                value={selectedModel}
                onChange={onModelChange}
                className="min-h-11 w-full rounded-xl border border-gray-200 bg-white px-3 text-base text-gray-900 focus:outline-2 focus:outline-blue-500 dark:border-white/10 dark:bg-zinc-800 dark:text-white"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <p className="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                {t`Gilt für die nächsten Stunden, Regen und Wind. Was danach kommt, ist eine Mischung aus mehreren Modellen.`}
              </p>
              {selectedModelInfo?.desc && (
                <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{selectedModelInfo.desc}</p>
              )}
              {modelCoverageWarning && (
                <p
                  className="mt-2 flex gap-2 rounded-xl border border-amber-200/70 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:border-amber-800/50 dark:bg-amber-950/40 dark:text-amber-100"
                  role="note"
                >
                  <Icon name="warning" className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>{modelCoverageWarning}</span>
                </p>
              )}
            </section>

            {location && (
              <section className="border-t border-gray-100 pt-5 dark:border-white/5">
                <Heading icon="sliders-horizontal" title={t`Mischung der Modelle`} />
                <ConsensusWeightSettings lat={location.latitude} lon={location.longitude} elevation={location.elevation} />
              </section>
            )}

            <section className="border-t border-gray-100 pt-5 dark:border-white/5">
              <WeatherPush />
            </section>

            <section className="border-t border-gray-100 pt-5 dark:border-white/5">
              <WidgetSettings />
            </section>

            {locationRows.length > 0 && (
              <section className="border-t border-gray-100 pt-5 dark:border-white/5">
                <Heading icon="map-pin" title={t`Standort`} />
                <dl className="divide-y divide-gray-100 text-sm dark:divide-white/5">
                  {locationRows.map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-4 py-2">
                      <dt className="text-gray-500 dark:text-gray-400">{label}</dt>
                      <dd className="text-right font-medium tabular-nums text-gray-700 dark:text-gray-200">{value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>
        </SheetBody>
      </BottomSheet>
    </div>,
    document.body,
  );
}
