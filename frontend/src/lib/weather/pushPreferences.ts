import { t } from '@lingui/core/macro';

/** Notification settings, mirrored from models.PushPreferences in the backend. */
export type WarningSeverity = 'Minor' | 'Moderate' | 'Severe' | 'Extreme';

export interface PushPreferences {
  report_enabled: boolean;
  report_time: string;
  rain_enabled: boolean;
  storm_enabled: boolean;
  warnings_enabled: boolean;
  warning_min_severity: WarningSeverity;
  pollen_enabled: boolean;
  pollen_types: string;
  quiet_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
  /** false as long as these are only the default values */
  stored?: boolean;
}

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  report_enabled: true,
  report_time: '08:00',
  rain_enabled: true,
  storm_enabled: true,
  warnings_enabled: true,
  warning_min_severity: 'Moderate',
  pollen_enabled: false,
  pollen_types: '',
  quiet_enabled: false,
  quiet_start: '22:00',
  quiet_end: '07:00',
};

export const WARNING_SEVERITY_OPTIONS: { value: WarningSeverity; label: string }[] = [
  { value: 'Minor', label: t`Ab Stufe 1: alle Warnungen` },
  { value: 'Moderate', label: t`Ab Stufe 2: markantes Wetter` },
  { value: 'Severe', label: t`Ab Stufe 3: Unwetter` },
  { value: 'Extreme', label: t`Nur Stufe 4: extremes Unwetter` },
];

/** DWD keys of the plants in order of flowering; `openMeteo` links them to the model values. */
export const POLLEN_OPTIONS: { key: string; label: string; openMeteo?: string }[] = [
  { key: 'Hasel', label: t`Hasel` },
  { key: 'Erle', label: t`Erle`, openMeteo: 'alder' },
  { key: 'Esche', label: t`Esche` },
  { key: 'Birke', label: t`Birke`, openMeteo: 'birch' },
  { key: 'Graeser', label: t`Gräser`, openMeteo: 'grass' },
  { key: 'Roggen', label: t`Roggen` },
  { key: 'Beifuss', label: t`Beifuß`, openMeteo: 'mugwort' },
  { key: 'Ambrosia', label: t`Ambrosia`, openMeteo: 'ragweed' },
];

export function parsePollenTypes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);
}

export function togglePollenType(raw: string, key: string): string {
  const selected = new Set(parsePollenTypes(raw));
  if (selected.has(key)) selected.delete(key);
  else selected.add(key);
  return POLLEN_OPTIONS.filter((option) => selected.has(option.key))
    .map((option) => option.key)
    .join(',');
}

/** Without a selection the app shows all plants. */
export function isPollenSelected(raw: string | null | undefined, key: string): boolean {
  const selected = parsePollenTypes(raw);
  return selected.length === 0 || selected.includes(key);
}

export function isPollenModelSelected(raw: string | null | undefined, type: string): boolean {
  const key = POLLEN_OPTIONS.find((option) => option.openMeteo === type)?.key;
  return key ? isPollenSelected(raw, key) : true;
}

/** "Bericht um 08:00 Uhr, Warnungen, Regen": everything that is on. */
export function describeWeatherPush(prefs: PushPreferences): string {
  const parts = [
    prefs.report_enabled && t`Bericht um ${prefs.report_time} Uhr`,
    prefs.warnings_enabled && t`Warnungen`,
    prefs.rain_enabled && t`Regen`,
    prefs.storm_enabled && t`Gewitter`,
    prefs.pollen_enabled && t`Pollen`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : t`Keine Meldungen`;
}
