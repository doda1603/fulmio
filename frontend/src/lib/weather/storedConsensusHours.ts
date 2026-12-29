import type { ConsensusData } from '../weatherService';
import { prepareWeatherDataForCache, restoreWeatherDataFromCache } from './cacheSerialization';
import { consensusLocationKey } from './consensusWeightMath';
import { mergeConsensusDaily } from './simpleForecast';
import { browserStore, firstFrom, sliceSeries, type StartStore } from './startSnapshot';
import type { WeatherData } from './types';

// Consensus hours of the next two days on this device. The weather page stores them, the
// dashboard shows the same values with them without loading the consensus itself: that counts at
// Open-Meteo as around 260 requests (three ensembles with 122 members in total and 20 variables),
// 5,000 per hour and 10,000 per day are free per connection.

const VERSION = 1;
const ENTRY = '/weather-consensus-hours';
/** The models recompute every three to six hours, so the consensus changes little in that time */
export const CONSENSUS_HOURS_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const KEPT_HOURS = 48;
const KEPT_PLACES = 4;
const HOUR_MS = 60 * 60 * 1000;

interface StoredHours {
  place: string;
  loadedAt: number;
  data: unknown;
}

type Place = Pick<WeatherData['location'], 'latitude' | 'longitude'>;

const placeKey = (place: Place) => consensusLocationKey(place.latitude, place.longitude);

async function readAll(store: StartStore, now: Date): Promise<StoredHours[]> {
  const text = await store.read();
  if (!text) return [];
  const saved = JSON.parse(text);
  if (saved.version !== VERSION || !Array.isArray(saved.places)) return [];
  return (saved.places as StoredHours[]).filter((entry) => {
    const age = now.getTime() - entry.loadedAt;
    return age >= 0 && age < CONSENSUS_HOURS_MAX_AGE_MS;
  });
}

/** Hours from `buildConsensusHourly` along with the daily values of the consensus, cut to two days */
export function shortConsensusHours(hours: WeatherData, consensus: ConsensusData, now: Date): WeatherData {
  const from = firstFrom(hours.hourly.time, new Date(now.getTime() - HOUR_MS));
  return {
    ...mergeConsensusDaily(hours, consensus),
    hourly: sliceSeries(hours.hourly, from, from + KEPT_HOURS),
    minutely15: undefined,
    airQuality: undefined,
  };
}

/**
 * Stores the hours. If the consensus lacks a model or ensemble (for example because the quota at
 * Open-Meteo is used up), nothing is stored, so the next call tries again.
 * Never throws.
 */
export async function saveConsensusHours(
  hours: WeatherData,
  consensus: ConsensusData,
  now: Date = new Date(),
  store: StartStore | null = browserStore(ENTRY),
): Promise<void> {
  if (!store || !consensus.isComplete) return;
  try {
    const place = placeKey(hours.location);
    const others = (await readAll(store, now).catch(() => [])).filter((entry) => entry.place !== place);
    const data = prepareWeatherDataForCache(shortConsensusHours(hours, consensus, now));
    const places = [{ place, loadedAt: consensus.loadedAt, data }, ...others].slice(0, KEPT_PLACES);
    await store.write(JSON.stringify({ version: VERSION, places }));
  } catch (err) {
    console.warn('Konsens-Stunden nicht gespeichert:', err);
  }
}

/** Stored hours for the place, at most two hours old, otherwise null. Never throws. */
export async function loadConsensusHours(
  place: Place,
  now: Date = new Date(),
  store: StartStore | null = browserStore(ENTRY),
): Promise<WeatherData | null> {
  if (!store) return null;
  try {
    const key = placeKey(place);
    const entry = (await readAll(store, now)).find((e) => e.place === key);
    if (!entry) return null;
    const data = restoreWeatherDataFromCache(entry.data) as WeatherData;
    // The same place when rounded: the grid point differs slightly depending on the model
    return { ...data, location: { ...data.location, latitude: place.latitude, longitude: place.longitude } };
  } catch (err) {
    console.warn('Konsens-Stunden nicht gelesen:', err);
    return null;
  }
}
