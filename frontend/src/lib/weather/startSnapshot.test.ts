import { describe, expect, it, vi } from 'vitest';
import type { WeatherData } from '../weatherService';
import {
  bringForward,
  dropStartSnapshot,
  loadStartSnapshot,
  saveStartSnapshot,
  type StartSnapshot,
  type StartStore,
} from './startSnapshot';

// weatherService pulls in `$app/environment` via authService and stores/theme
vi.mock('../authService', () => ({ authService: {} }));

const HOUR = 3600_000;
const DAYS = 5;
/** December 21, 2026, 00:00 in Berlin */
const DAY0 = Date.UTC(2026, 11, 20, 23);
const at = (day: number, hour: number, minute = 0) => new Date(DAY0 + (day * 24 + hour) * HOUR + minute * 60_000);

const series = (n: number, value: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => value(i));

/** Fetched on December 21 at 22:10: temperature = hour since 00:00 on December 21, 2 days of quarter hours */
function forecast(fetched = at(0, 22, 10)): WeatherData {
  const hours = DAYS * 24;
  const quarters = 2 * 96;
  return {
    location: { latitude: 47.99, longitude: 7.85, elevation: 280, timezone: 'Europe/Berlin', timezoneAbbreviation: 'CET' },
    fetchedAt: fetched.getTime(),
    current: {
      time: at(0, 22), temperature: 99, humidity: 80, isDay: false, precipitation: 0, rain: 0, showers: 0,
      snowfall: 0, snowDepth: 0.2, cloudCover: 50, windSpeed: 10, windDirection: 200, windGusts: 130,
      surfacePressure: 1010, weatherCode: 3,
    },
    hourly: {
      time: Array.from({ length: hours }, (_, i) => new Date(DAY0 + i * HOUR)),
      temperature: series(hours, (i) => i),
      precipitation: series(hours, (i) => (i === 31 ? 2 : 0)),
      rain: series(hours, (i) => (i === 31 ? 2 : 0)),
      windGusts: series(hours, () => 20),
      snowDepth: series(hours, (i) => i / 100),
      isDay: series(hours, (i) => (i % 24 >= 8 && i % 24 < 17 ? 1 : 0)),
      cape: null,
    },
    minutely15: {
      time: Array.from({ length: quarters }, (_, i) => new Date(DAY0 + i * 15 * 60_000)),
      temperature: series(quarters, (i) => i / 4 + 0.5),
      precipitation: series(quarters, () => 0.1),
    },
    daily: {
      time: Array.from({ length: DAYS }, (_, i) => new Date(DAY0 + i * 24 * HOUR)),
      dateKey: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'],
      sunrise: Array.from({ length: DAYS }, (_, i) => at(i, 8, 15)),
      sunset: Array.from({ length: DAYS }, (_, i) => at(i, 16, 35)),
      temperatureMax: series(DAYS, (i) => 10 + i),
      dewPointMax: series(DAYS, (i) => i),
    },
    hazards: [{ id: 'x', level: 'warning', title: 'Orkanböen aktuell', description: '', icon: 'tornado' }],
  } as unknown as WeatherData;
}

const location = { id: 1, name: 'Freiburg', latitude: 47.99, longitude: 7.85 } as StartSnapshot['location'];

function snapshot(overrides: Partial<StartSnapshot> = {}): StartSnapshot {
  return {
    userId: 'anna',
    model: 'best_match',
    gps: false,
    location,
    favorite: { id: 'f1', location, addedAt: new Date('2026-01-02T03:04:05Z'), isDefault: true },
    data: forecast(),
    ...overrides,
  };
}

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

const wanted = { userId: 'anna', model: 'best_match', gps: false };

describe('bringForward', () => {
  it('lässt frische Daten, wie sie sind', () => {
    const data = forecast();
    expect(bringForward(data, at(0, 22, 20))).toBe(data);
  });

  it('beginnt am nächsten Morgen mit heute und nimmt „Jetzt“ aus der Vorhersage', () => {
    const next = bringForward(forecast(), at(1, 7, 40))!;
    expect(next.daily.dateKey?.[0]).toBe('2026-12-22');
    expect(next.daily.time).toHaveLength(DAYS - 1);
    expect(next.daily.temperatureMax?.[0]).toBe(11);
    expect(next.hourly.time[0]).toEqual(at(1, 0));
    expect(next.hourly.temperature?.[0]).toBe(24);
    expect(next.hourly.time).toHaveLength((DAYS - 1) * 24);
    expect(next.hourly.cape).toBeNull();
    expect(next.minutely15?.time[0]).toEqual(at(1, 0));
    // Quarter hour from 7:30 on December 22, not the 99° from last night
    expect(next.current.time).toEqual(at(1, 7, 30));
    expect(next.current.temperature).toBe(32);
    expect(next.current.isDay).toBe(false);
    expect(next.current.snowDepth).toBe(0.2);
    // Hurricane-force gusts from last night no longer apply now
    expect(next.hazards?.some((h) => h.title.startsWith('Orkan'))).toBe(false);
    // The data time remains that of the real fetch
    expect(next.fetchedAt).toBe(at(0, 22, 10).getTime());
  });

  it('rechnet Mengen aus der Stunde auf 15 Minuten um, wenn es keine Viertelstunden gibt', () => {
    const data = forecast();
    data.minutely15 = undefined;
    const next = bringForward(data, at(1, 7, 40))!;
    expect(next.current.temperature).toBe(31);
    expect(next.current.precipitation).toBe(0.5);
    expect(next.current.rain).toBe(0.5);
  });

  it('lässt Viertelstunden weg, die nicht mehr bis jetzt reichen', () => {
    const next = bringForward(forecast(at(0, 23)), at(2, 10))!;
    expect(next.minutely15).toBeUndefined();
    expect(next.current.temperature).toBe(58);
  });

  it('verwirft zu alte Daten und solche ohne Abrufzeit', () => {
    expect(bringForward(forecast(), at(2, 22, 11))).toBeNull();
    const data = forecast();
    data.fetchedAt = undefined;
    expect(bringForward(data, at(0, 23))).toBeNull();
  });

  it('verwirft Daten, die heute nicht abdecken', () => {
    const data = forecast();
    data.daily.time = data.daily.time.slice(0, 1);
    data.daily.dateKey = ['2026-12-21'];
    expect(bringForward(data, at(1, 7))).toBeNull();
  });
});

describe('Startwetter speichern und lesen', () => {
  it('liefert Ort, Favorit und Vorhersage zurück', async () => {
    const store = memoryStore();
    await saveStartSnapshot(snapshot(), store);
    const loaded = (await loadStartSnapshot(wanted, at(1, 7, 40), store))!;
    expect(loaded.location.name).toBe('Freiburg');
    expect(loaded.favorite?.addedAt).toEqual(new Date('2026-01-02T03:04:05Z'));
    expect(loaded.data.hourly.temperature).toBeInstanceOf(Float32Array);
    // Series that used to come back as an object instead of a series
    expect(loaded.data.daily.dewPointMax).toEqual(new Float32Array([1, 2, 3, 4]));
    expect(loaded.data.hourly.snowDepth).toHaveLength((DAYS - 1) * 24);
  });

  it('gilt nur für dasselbe Konto, Modell und dieselbe Startart', async () => {
    const store = memoryStore();
    await saveStartSnapshot(snapshot(), store);
    const now = at(0, 22, 30);
    expect(await loadStartSnapshot({ ...wanted, userId: 'ben' }, now, store)).toBeNull();
    expect(await loadStartSnapshot({ ...wanted, model: 'icon_seamless' }, now, store)).toBeNull();
    expect(await loadStartSnapshot({ ...wanted, gps: true }, now, store)).toBeNull();
    expect(await loadStartSnapshot(wanted, now, store)).not.toBeNull();
  });

  it('wirft nie: kaputter Inhalt, kein Speicher, voller Speicher', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = memoryStore();
    store.text = '{kaputt';
    expect(await loadStartSnapshot(wanted, at(0, 23), store)).toBeNull();
    expect(await loadStartSnapshot(wanted, at(0, 23), null)).toBeNull();
    const full = { ...memoryStore(), write: async () => Promise.reject(new Error('QuotaExceeded')) };
    await expect(saveStartSnapshot(snapshot(), full)).resolves.toBeUndefined();
    await expect(saveStartSnapshot(snapshot(), null)).resolves.toBeUndefined();
    warn.mockRestore();
  });

  it('vergisst den Stand', async () => {
    const store = memoryStore();
    await saveStartSnapshot(snapshot(), store);
    await dropStartSnapshot(store);
    expect(await loadStartSnapshot(wanted, at(0, 22, 30), store)).toBeNull();
  });
});
