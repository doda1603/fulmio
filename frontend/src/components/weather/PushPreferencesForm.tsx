import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import type { IconName } from '$lib/icons/glyphs';
import { pushService } from '$lib/pushService';
import { toast } from '$lib/ui/toast';
import { pollenSelection } from '$lib/weather/pollenSelection';
import {
  POLLEN_OPTIONS,
  WARNING_SEVERITY_OPTIONS,
  parsePollenTypes,
  togglePollenType,
  type PushPreferences,
} from '$lib/weather/pushPreferences';
import { createPushPreferencesSaver } from '$lib/weather/pushPreferencesSaver';
import { Icon } from '../ui/Icon';

interface Props {
  prefs: PushPreferences;
  onChange: (prefs: PushPreferences) => void;
}

interface SwitchRowProps {
  icon: IconName;
  /** icon color */
  tone: string;
  title: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const inputClass =
  'min-h-11 rounded-xl border border-gray-200 bg-white px-3 text-base text-gray-800 dark:border-zinc-600 dark:bg-zinc-800 dark:text-gray-100';

/** Like the switch in the admin area, but with an icon instead of an emoji */
function SwitchRow({ icon, tone, title, hint, checked, onChange }: SwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-gray-800"
    >
      <span className="flex w-6 shrink-0 justify-center" aria-hidden="true">
        <Icon name={icon} className={`h-5 w-5 ${tone}`} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">{title}</span>
        {hint && <span className="block text-xs text-gray-600 dark:text-gray-400">{hint}</span>}
      </span>
      <span
        className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${checked ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'}`}
        aria-hidden="true"
      >
        <span
          className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : ''}`}
        />
      </span>
    </button>
  );
}

export function PushPreferencesForm({ prefs, onChange }: Props) {
  const [saver] = useState(() =>
    createPushPreferencesSaver(
      (next) => pushService.savePreferences(next),
      () => toast.error(t`Einstellungen konnten nicht gespeichert werden`),
    ),
  );
  useEffect(() => () => saver.leave(), [saver]);

  function update(patch: Partial<PushPreferences>) {
    const next = { ...prefs, ...patch };
    onChange(next);
    pollenSelection.set(next.pollen_types);
    saver.schedule(next);
  }

  /** A time typed halfway counts as empty for the browser. */
  function updateTime(report_time: string) {
    if (report_time) update({ report_time });
  }

  const selectedPollen = parsePollenTypes(prefs.pollen_types);

  return (
    <div className="mt-4 space-y-1">
      <h4 className="px-3 text-sm font-semibold text-gray-700 dark:text-gray-300">{t`Was soll gemeldet werden?`}</h4>

      <SwitchRow
        icon="sun"
        tone="text-amber-500 dark:text-amber-400"
        title={t`Täglicher Wetterbericht`}
        checked={prefs.report_enabled}
        onChange={(report_enabled) => update({ report_enabled })}
      />
      {prefs.report_enabled && (
        <label className="flex items-center justify-between gap-3 px-3 py-1 text-sm text-gray-700 dark:text-gray-300">
          <span>{t`Uhrzeit`}</span>
          {/* Not controlled: with half a time in it, the field would jump back to the old one */}
          <input type="time" className={inputClass} defaultValue={prefs.report_time} onChange={(e) => updateTime(e.currentTarget.value)} />
        </label>
      )}

      <SwitchRow
        icon="warning"
        tone="text-orange-500 dark:text-orange-400"
        title={t`Amtliche Warnungen`}
        hint={t`Sofort, sobald eine neue Warnung für deinen Standardort gilt`}
        checked={prefs.warnings_enabled}
        onChange={(warnings_enabled) => update({ warnings_enabled })}
      />
      {prefs.warnings_enabled && (
        <label className="flex flex-wrap items-center justify-between gap-2 px-3 py-1 text-sm text-gray-700 dark:text-gray-300">
          <span>{t`Melden`}</span>
          <select
            className={inputClass}
            value={prefs.warning_min_severity}
            onChange={(e) => update({ warning_min_severity: e.currentTarget.value as PushPreferences['warning_min_severity'] })}
          >
            {WARNING_SEVERITY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <SwitchRow
        icon="cloud-rain"
        tone="text-sky-600 dark:text-sky-400"
        title={t`Regen in Kürze`}
        checked={prefs.rain_enabled}
        onChange={(rain_enabled) => update({ rain_enabled })}
      />
      <SwitchRow
        icon="cloud-lightning"
        tone="text-violet-600 dark:text-violet-400"
        title={t`Gewitterzellen`}
        checked={prefs.storm_enabled}
        onChange={(storm_enabled) => update({ storm_enabled })}
      />
      <SwitchRow
        icon="grains"
        tone="text-lime-600 dark:text-lime-400"
        title={t`Pollenflug`}
        hint={t`Einmal am Tag zur Uhrzeit des Berichts, nur in Deutschland`}
        checked={prefs.pollen_enabled}
        onChange={(pollen_enabled) => update({ pollen_enabled })}
      />

      <div className="px-3 pb-1 pt-2">
        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">{t`Meine Pollen`}</p>
        <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
          {selectedPollen.length ? t`Die App zeigt nur diese Pflanzen.` : t`Nichts gewählt: Die App zeigt alle Pflanzen.`}
          {prefs.pollen_enabled && !selectedPollen.length && <> {t`Für die Meldung bitte mindestens eine wählen.`}</>}
        </p>
        <div className="flex flex-wrap gap-2">
          {POLLEN_OPTIONS.map((option) => {
            const active = selectedPollen.includes(option.key);
            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={active}
                className={`min-h-11 rounded-full border px-3 text-sm transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-gray-200 dark:hover:bg-zinc-700'
                }`}
                onClick={() => update({ pollen_types: togglePollenType(prefs.pollen_types, option.key) })}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
