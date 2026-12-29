import { warningTitle } from './warningText';
import type { WeatherData, WeatherHazard } from '../weatherService';
import { fetchOfficialWarnings, type OfficialWeatherWarning } from './officialWarnings';

function capSeverityToLevel(severity: string): WeatherHazard['level'] {
  const s = severity.toLowerCase();
  if (s === 'extreme' || s === 'severe') return 'warning';
  if (s === 'moderate') return 'watch';
  return 'info';
}

function officialToHazard(w: OfficialWeatherWarning): WeatherHazard {
  return {
    id: `dwd-cap-${w.id}`,
    level: capSeverityToLevel(w.severity),
    title: warningTitle(w),
    description: w.description || w.headline,
    icon: 'warning',
    official: true,
    source: 'DWD',
  };
}

/** Merges already loaded DWD CAP warnings into weather hazards (deduped by title). */
export function applyOfficialHazards<T extends WeatherData>(
  data: T,
  official: OfficialWeatherWarning[],
): T {
  if (official.length === 0) {
    return data;
  }
  const existing = data.hazards ?? [];
  const titles = new Set(existing.map((h) => h.title.toLowerCase()));
  const merged = [...existing];
  for (const w of official) {
    const h = officialToHazard(w);
    if (!titles.has(h.title.toLowerCase())) {
      merged.unshift(h);
      titles.add(h.title.toLowerCase());
    }
  }
  return { ...data, hazards: merged };
}

/** Fetches DWD CAP warnings and merges them into weather hazards. */
export async function mergeOfficialHazards(data: WeatherData): Promise<WeatherData> {
  let official: OfficialWeatherWarning[] = [];
  try {
    official = await fetchOfficialWarnings(data.location.latitude, data.location.longitude);
  } catch {
    return data;
  }
  return applyOfficialHazards(data, official);
}
