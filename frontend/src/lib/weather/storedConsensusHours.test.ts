import { describe, expect, it, vi } from 'vitest';
import type { ConsensusData } from '../weatherService';
import type { StartStore } from './startSnapshot';
import { CONSENSUS_HOURS_MAX_AGE_MS, loadConsensusHours, saveConsensusHours } from './storedConsensusHours';
import type { WeatherData } from './types';
import { zonedMidnight } from './utils';

// weatherService pulls in `$app/environment` via authService and stores/theme
vi.mock('../authService', () => ({ authService: {} }));

const TZ = 'Europe/Berlin';
const HOUR = 3600_000;
const DAYS = 5;
const KEYS = Array.from({ length: DAYS }, (_, i) => `2026-12-${22 + i}`);
const MIDNIGHT = zonedMidnight(KEYS[0], TZ).getTime();
const NOW = new Date(MIDNIGHT + 10.5 * HOUR);

function memoryStore(): StartStore & { text: string | null } {
  return {
    text: null,
    async read() {
      return this.text;
    },
    async write(text) {
      this.text = text;
    },
    async clear() {
      this.text = null;
    },
  };
}

/** Temperature = hour since midnight */
function hoursOf(latitude = 48.001): WeatherData {
  const n = DAYS * 24;
  return {
    location: { latitude, longitude: 7.852, elevation: 280, timezone: TZ, timezoneAbbreviation: 'CET' },
    current: { time: NOW, temperature: 4 },
    hourly: {
      time: Array.from({ length: n }, (_, i) => new Date(MIDNIGHT + i * HOUR)),
      temperature: Float32Array.from({ length: n }, (_, i) => (i === 12 ? Number.NaN : i)),
      cape: null,
    },
    daily: {
      time: KEYS.map((k) => zonedMidnight(k, TZ)),
      dateKey: [...KEYS],
      sunshineDuration: new Float32Array(DAYS).fill(9 * 3600),
      sunrise: [],
      sunset: [],
    },
  } as unknown as WeatherData;
}

const consensusAt = (loadedAt: Date, extra: Partial<ConsensusData> = {}) =>
  ({ days: [{ date: KEYS[0], sunshineHours: 2 }], loadedAt: loadedAt.getTime(), isComplete: true, ...extra }) as unknown as ConsensusData;

const later = (ms: number) => new Date(NOW.getTime() + ms);

describe('Konsens-Stunden auf dem Gerät', () => {
  it('liefert zwei Tage ab der vorigen Stunde samt Tageswerten des Konsens', async () => {
    const store = memoryStore();
    await saveConsensusHours(hoursOf(), consensusAt(NOW), NOW, store);
    const loaded = (await loadConsensusHours({ latitude: 48.001, longitude: 7.852 }, later(HOUR), store))!;
    expect(loaded.hourly.time).toHaveLength(48);
    expect(loaded.hourly.time[0]).toEqual(new Date(MIDNIGHT + 10 * HOUR));
    expect(loaded.hourly.temperature?.[0]).toBe(10);
    // No value stays no value and does not become 0
    expect(loaded.hourly.temperature?.[2]).toBeNaN();
    expect(loaded.daily.sunshineDuration?.[0]).toBe(2 * 3600);
  });

  it('gilt für denselben Ort auf rund einen Kilometer, mit dessen Koordinaten', async () => {
    const store = memoryStore();
    await saveConsensusHours(hoursOf(), consensusAt(NOW), NOW, store);
    const loaded = await loadConsensusHours({ latitude: 47.998, longitude: 7.849 }, NOW, store);
    expect(loaded?.location).toMatchObject({ latitude: 47.998, longitude: 7.849, timezone: TZ });
    expect(await loadConsensusHours({ latitude: 48.1, longitude: 7.85 }, NOW, store)).toBeNull();
  });

  it('verfällt nach zwei Stunden', async () => {
    const store = memoryStore();
    await saveConsensusHours(hoursOf(), consensusAt(NOW), NOW, store);
    const place = hoursOf().location;
    expect(await loadConsensusHours(place, later(CONSENSUS_HOURS_MAX_AGE_MS - 1), store)).not.toBeNull();
    expect(await loadConsensusHours(place, later(CONSENSUS_HOURS_MAX_AGE_MS), store)).toBeNull();
  });

  it('merkt mehrere Orte, je Ort nur den letzten Stand und höchstens vier', async () => {
    const store = memoryStore();
    for (const lat of [48, 50, 52, 54, 48, 56]) await saveConsensusHours(hoursOf(lat), consensusAt(NOW), NOW, store);
    const places = JSON.parse(store.text!).places.map((p: { place: string }) => p.place);
    expect(places).toEqual(['56.00_7.85', '48.00_7.85', '54.00_7.85', '52.00_7.85']);
  });

  it('legt einen unvollständigen Konsens nicht ab', async () => {
    const store = memoryStore();
    await saveConsensusHours(hoursOf(), consensusAt(NOW, { isComplete: false }), NOW, store);
    expect(store.text).toBeNull();
  });

  it('wirft nie: kaputter Inhalt, kein Speicher, voller Speicher', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = memoryStore();
    store.text = '{kaputt';
    expect(await loadConsensusHours(hoursOf().location, NOW, store)).toBeNull();
    expect(await loadConsensusHours(hoursOf().location, NOW, null)).toBeNull();
    // A broken entry is overwritten
    await saveConsensusHours(hoursOf(), consensusAt(NOW), NOW, store);
    expect(await loadConsensusHours(hoursOf().location, NOW, store)).not.toBeNull();
    const full = { ...memoryStore(), write: async () => Promise.reject(new Error('QuotaExceeded')) };
    await expect(saveConsensusHours(hoursOf(), consensusAt(NOW), NOW, full)).resolves.toBeUndefined();
    warn.mockRestore();
  });
});
