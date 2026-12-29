import type { WeatherData } from './types';
import { finiteOrNull } from './utils';

// Hours of the weather page: strip, slider, sentence in the hero, tips and "Wann passt es?"
// calculate with the consensus hours like the daily list, so they do not contradict it.
//
// The next hours stay with the view: they contain radar and quarter hours, which the
// consensus does not know, and "Jetzt" must match the big number. After that it passes into the consensus.

/**
 * This many hours after the current one keep the view's precipitation, thunderstorm and visibility: all
 * that reach into the next two hours (radar, rain card). The value of an hour applies up
 * to its timestamp, hence three.
 */
const NOWCAST_HOURS = 3;
/** From this hour after the current one on, temperature, clouds and wind also come entirely from the consensus */
const HANDOVER_HOURS = 4;

/** Glide into the consensus over `HANDOVER_HOURS`, otherwise the curve would have a kink */
const GLIDING = ['temperature', 'humidity', 'dewPoint', 'cloudCover', 'windSpeed', 'windGusts'] as const;
/** Belong together per hour and switch all at once after `NOWCAST_HOURS` */
const SWITCHING = [
  'precipitationProbability',
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'weatherCode',
  'visibility',
  'thunderstormProbability',
  'cape',
  'liftedIndex',
] as const;

type HourField = (typeof GLIDING)[number] | (typeof SWITCHING)[number];

/**
 * `weatherData` with the hours from the consensus (`buildConsensusHourly`). The time axis, and with it the
 * indices of the selected hour, stay, as do "Jetzt", radar, quarter hours, sun mix and
 * everything up to the current hour (`nowIndex`). Where the consensus has nothing, the model stays.
 */
export function withConsensusHours(
  weatherData: WeatherData,
  consensusHourly: WeatherData | null,
  nowIndex: number,
): WeatherData {
  const times = weatherData.hourly?.time;
  if (!consensusHourly || !times?.length) return weatherData;
  const here = weatherData.location;
  const there = consensusHourly.location;
  // On a change of place the hours still belong to the old place
  if (here.latitude !== there.latitude || here.longitude !== there.longitude) return weatherData;

  const indexOf = new Map(consensusHourly.hourly.time.map((t, i) => [t.getTime(), i]));
  const consensusIndex = times.map((t) => indexOf.get(t.getTime()) ?? -1);
  const hourly = { ...weatherData.hourly };

  const blend = (field: HourField, viewShare: (offset: number) => number) => {
    const consensus = consensusHourly.hourly[field];
    if (!consensus) return;
    const view = weatherData.hourly[field];
    hourly[field] = Float32Array.from(times, (_, i) => {
      const own = finiteOrNull(view?.[i]);
      const mixed = consensusIndex[i] < 0 ? null : finiteOrNull(consensus[consensusIndex[i]]);
      if (own === null || mixed === null) return own ?? mixed ?? Number.NaN;
      const share = viewShare(i - nowIndex);
      return own * share + mixed * (1 - share);
    });
  };

  for (const field of GLIDING) blend(field, (offset) => Math.min(1, Math.max(0, 1 - offset / HANDOVER_HOURS)));
  for (const field of SWITCHING) blend(field, (offset) => (offset <= NOWCAST_HOURS ? 1 : 0));

  // The consensus does not know the ground temperature: it follows the air by the same amount,
  // otherwise icy surfaces from a colder model would apply under mild consensus air
  const ground = weatherData.hourly.groundTemperature;
  if (ground) {
    hourly.groundTemperature = Float32Array.from(times, (_, i) => {
      const before = finiteOrNull(weatherData.hourly.temperature?.[i]);
      const after = finiteOrNull(hourly.temperature?.[i]);
      return before === null || after === null ? ground[i] : ground[i] + after - before;
    });
  }

  return { ...weatherData, hourly };
}
