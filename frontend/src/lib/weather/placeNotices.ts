import type { OfficialWeatherWarning } from './officialWarnings';
import type { WeatherHazard } from './types';

// The app's own notices (model and radar) below the header of the weather page. Whatever already has
// its own card there is left out: official warnings, snow and icy surfaces (winter card), rain
// soon (rain card).

type Topic = 'cell' | 'thunder' | 'wind' | 'rain' | 'heat' | 'frost';

const TOPIC_BY_ID: readonly [prefix: string, topic: Topic][] = [
  ['konrad-cell-', 'cell'],
  ['thunder', 'thunder'],
  ['lightning-', 'thunder'],
  ['wind-', 'wind'],
  ['rain-', 'rain'],
  ['heat-', 'heat'],
  ['freeze-', 'frost'],
];

/**
 * Rain soon is in the rain card. The suspicion of thunderstorms from surface air pressure is
 * already met at 100 m elevation by any windy rain and is no use as a notice.
 */
const SILENT = ['rain-soon-', 'thunder-fallback-'] as const;

function topicOf(hazard: WeatherHazard): Topic | null {
  if (hazard.official || SILENT.some((prefix) => hazard.id.startsWith(prefix))) return null;
  return TOPIC_BY_ID.find(([prefix]) => hazard.id.startsWith(prefix))?.[1] ?? null;
}

// The DWD warns in German, Meteoalarm mostly in English
const OFFICIAL_TOPICS: readonly [pattern: RegExp, topic: Topic][] = [
  [/gewitter|thunder/i, 'thunder'],
  [/b(ö|oe)en|sturm|orkan|wind|storm/i, 'wind'],
  [/regen|rain/i, 'rain'],
  [/hitze|heat|high.temp/i, 'heat'],
  [/frost|cold|low.temp/i, 'frost'],
];

const RANK: Record<WeatherHazard['level'], number> = { warning: 0, watch: 1, info: 2 };
const MAX_NOTICES = 3;

/**
 * At most three notices, the most urgent first, one per topic.
 *
 * @param measured Notices on the model's data with radar and measurements (`weatherData.hazards`):
 *   They apply to thunderstorm cells and wind, because the mean of many runs dampens the gusts.
 * @param shown Notices on the hours the page shows: they apply to everything else, otherwise
 *   heavy rain would appear here that the daily list knows nothing about.
 * @param official Official warnings at the place; on the same topic the app's own notice stays silent.
 */
export function placeNotices(
  measured: readonly WeatherHazard[],
  shown: readonly WeatherHazard[],
  official: readonly OfficialWeatherWarning[] = [],
): WeatherHazard[] {
  const covered = new Set<Topic>();
  for (const warning of official) {
    if (warning.scope === 'country') continue;
    const text = `${warning.event} ${warning.headline}`;
    for (const [pattern, topic] of OFFICIAL_TOPICS) if (pattern.test(text)) covered.add(topic);
  }

  const fromModel = (topic: Topic | null) => topic === 'cell' || topic === 'wind';
  const candidates = [
    ...measured.filter((h) => fromModel(topicOf(h))),
    ...shown.filter((h) => topicOf(h) !== null && !fromModel(topicOf(h))),
  ].sort((a, b) => RANK[a.level] - RANK[b.level]);

  // A cell on the radar says more than any probability; an official thunderstorm warning
  // does not replace it, because the cell names minutes
  if (candidates.some((h) => topicOf(h) === 'cell')) covered.add('thunder');

  const notices: WeatherHazard[] = [];
  for (const hazard of candidates) {
    const topic = topicOf(hazard);
    if (topic === null || covered.has(topic)) continue;
    covered.add(topic);
    notices.push(hazard);
  }
  return notices.slice(0, MAX_NOTICES);
}
