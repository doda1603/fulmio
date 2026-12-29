import { t } from '@lingui/core/macro';
import { percent } from '$lib/i18n/format';
import {
  addCustomWeightSegment,
  applySegmentPercents,
  applySegmentRange,
  consensusLocationKey,
  consensusWeightsStore,
  redistributePercents,
  removeCustomWeightSegment,
  resetConsensusWeightsToStandard,
  startCustomFromDefaults,
  type ConsensusPercentWeights,
} from '$lib/consensusWeightsService';
import { useStore } from '$lib/react/useStore';
import { CONSENSUS_MAX_SEGMENTS, CONSENSUS_SEGMENT_UI_MAX_DAY } from '$lib/weather/consensusWeightMath';
import { WeatherService, formatConsensusModelWeights, getConsensusTerrainLabel } from '$lib/weatherService';
import { Icon } from '../ui/Icon';

// How strongly the three models feed into the days and hours of the weather page, per place
interface Props {
  lat: number;
  lon: number;
  elevation?: number;
}

const SLIDER_ROWS: { key: keyof ConsensusPercentWeights; label: string }[] = [
  { key: 'auto', label: t`Auto` },
  { key: 'ecmwf', label: 'ECMWF' },
  { key: 'gfs', label: 'GFS' },
];

const DAY_OPTIONS = Array.from({ length: CONSENSUS_SEGMENT_UI_MAX_DAY }, (_, i) => i + 1);

function dayLabel(n: number): string {
  return n === 1 ? t`Tag 1 (heute)` : t`Tag ${n}`;
}

export function ConsensusWeightSettings({ lat, lon, elevation }: Props) {
  const store = useStore(consensusWeightsStore);
  const defaults = WeatherService.getConsensusDefaults(lat, lon, elevation);

  const storeMatches = store.ready && store.locationKey === consensusLocationKey(lat, lon);
  const isCustom = storeMatches && store.mode === 'custom' && (store.segments?.length ?? 0) > 0;
  const segments = isCustom && store.segments ? store.segments : [];

  function chooseStandard() {
    if (isCustom) void resetConsensusWeightsToStandard();
  }

  function chooseCustom() {
    if (!isCustom) startCustomFromDefaults();
  }

  if (!storeMatches) return null;

  const modes = [
    { custom: false, label: t({ message: 'Standard', context: 'default weights' }), choose: chooseStandard },
    { custom: true, label: t({ message: 'Eigene', context: 'own weights' }), choose: chooseCustom },
  ];

  return (
    <>
      <div className="flex gap-1 rounded-full bg-gray-100 p-1 dark:bg-zinc-800" role="group" aria-label={t`Gewichtung der Modelle`}>
        {modes.map((option) => (
          <button
            key={option.label}
            type="button"
            className={`min-h-11 flex-1 rounded-full px-3 text-sm font-semibold transition-colors ${
              isCustom === option.custom
                ? 'bg-white text-gray-900 shadow-sm dark:bg-zinc-600 dark:text-white'
                : 'text-gray-600 dark:text-gray-300'
            }`}
            aria-pressed={isCustom === option.custom}
            onClick={option.choose}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
        {t`Tage und Stunden sind eine Mischung aus drei Wettermodellen. Standard für diesen Ort (${getConsensusTerrainLabel(defaults.terrainType)}): ${formatConsensusModelWeights(defaults.weights)}.`}{' '}
        {isCustom && t`Deine Gewichtung gilt nur hier, Tage ohne eigenen Bereich nehmen den Standard.`}
      </p>

      {isCustom && (
        <div className="mt-3 space-y-3">
          {segments.map((seg, index) => (
            <div key={index} className="space-y-2.5 rounded-2xl border border-gray-200 p-3 dark:border-white/10">
              <div className="flex items-end gap-2">
                {[
                  { label: t({ message: 'Von', context: 'day range' }), value: seg.from, change: (from: number) => applySegmentRange(index, from, seg.to) },
                  { label: t({ message: 'Bis', context: 'day range' }), value: seg.to, change: (to: number) => applySegmentRange(index, seg.from, to) },
                ].map((field) => (
                  <label key={field.label} className="min-w-0 flex-1">
                    <span className="mb-0.5 block text-xs font-medium text-gray-500 dark:text-gray-400">{field.label}</span>
                    <select
                      className="min-h-11 w-full rounded-xl border border-gray-200 bg-white px-2 text-base text-gray-900 dark:border-white/10 dark:bg-zinc-800 dark:text-white"
                      value={field.value}
                      onChange={(e) => field.change(Number(e.currentTarget.value))}
                    >
                      {DAY_OPTIONS.map((d) => (
                        <option key={d} value={d}>
                          {dayLabel(d)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                {segments.length > 1 && (
                  <button
                    type="button"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-500 hover:bg-red-50 hover:text-red-600 dark:text-gray-400 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                    aria-label={t`Bereich entfernen`}
                    onClick={() => removeCustomWeightSegment(index)}
                  >
                    <Icon name="x" className="h-4 w-4" />
                  </button>
                )}
              </div>

              {SLIDER_ROWS.map((row) => (
                <label key={row.key} className="block">
                  <span className="flex items-center justify-between text-sm text-gray-700 dark:text-gray-200">
                    <span className="font-medium">{row.label}</span>
                    <span className="font-semibold tabular-nums">{percent(seg.weights[row.key])}</span>
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={seg.weights[row.key]}
                    className="h-8 w-full accent-blue-600"
                    onChange={(e) =>
                      applySegmentPercents(index, redistributePercents(seg.weights, row.key, Number(e.currentTarget.value)), true)
                    }
                  />
                </label>
              ))}
            </div>
          ))}

          {segments.length < CONSENSUS_MAX_SEGMENTS && (
            <button
              type="button"
              className="min-h-11 w-full rounded-xl bg-gray-100 px-3 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-200 dark:bg-zinc-800 dark:text-gray-200 dark:hover:bg-zinc-700"
              onClick={() => addCustomWeightSegment()}
            >
              {t`Weiteren Zeitraum anlegen`}
            </button>
          )}
        </div>
      )}
    </>
  );
}
