import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeatherService, trimEnsembleData, type WeatherData } from './weatherService';
import { prepareWeatherDataForCache, restoreWeatherDataFromCache } from './weather/cacheSerialization';

vi.mock('./authService', () => ({ authService: {} }));

const DAY = new Date('2026-10-04T00:00:00+02:00');

function controlRun(tempMax: number): WeatherData {
  return {
    location: { latitude: 50, longitude: 10, timezone: 'Europe/Berlin', elevation: 200 },
    current: { time: DAY },
    hourly: { time: [] },
    daily: {
      time: [DAY],
      dateKey: ['2026-10-04'],
      sunrise: [],
      sunset: [],
      temperatureMax: new Float32Array([tempMax]),
      temperatureMin: new Float32Array([tempMax - 10]),
    },
  } as unknown as WeatherData;
}

describe('Konsens mit ausgefallenem Lauf', () => {
  afterEach(() => vi.restoreAllMocks());

  it('jedes Modell behält sein eigenes Gewicht, wenn best_match ausfällt', async () => {
    vi.spyOn(WeatherService, 'fetchEnsembleCompare').mockResolvedValue([]);
    const fetchSpy = vi.spyOn(WeatherService, 'fetchWeatherData').mockImplementation(async (_lat, _lon, _loc, opts) => {
      if (opts?.model === 'best_match') throw new Error('429');
      return controlRun(opts?.model === 'ecmwf_ifs' ? 10 : 20);
    });

    const result = await WeatherService.fetchConsensusData(50.11, 10.11, {
      days: 1,
      modelWeights: { best_match: 0.5, ecmwf_ifs: 0.4, gfs_seamless: 0.1 },
    });

    // ECMWF 10 °C with 0.4 and GFS 20 °C with 0.1 → 12 °C. With index-based matching it would be 14.4 °C.
    expect(result.days[0].tempMax).toBeCloseTo(12, 1);
    expect(result.modelsUsed).not.toContain('best_match');
    // Internal runs without air quality
    for (const call of fetchSpy.mock.calls) {
      expect(call[3]?.includeAirQuality).toBe(false);
    }
  });
});

describe('fetchEnsembleData', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function ensembleResponse(days: number) {
    const time = Array.from({ length: days }, (_, i) => `2026-10-${String(4 + i).padStart(2, '0')}`);
    const hourly = Array.from({ length: days * 24 }, (_, h) => `2026-10-04T${String(h % 24).padStart(2, '0')}:00`);
    return {
      daily: { time, temperature_2m_max: time.map(() => 15), temperature_2m_min: time.map(() => 5) },
      hourly: { time: hourly, temperature_2m: hourly.map(() => 10) },
    };
  }

  it('zwei parallele Aufrufe ergeben einen Fetch', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(ensembleResponse(15))));
    vi.stubGlobal('fetch', fetchMock);

    const [a, b] = await Promise.all([
      WeatherService.fetchEnsembleData(53.55, 9.99, 'ecmwf_ifs', { days: 15 }),
      WeatherService.fetchEnsembleData(53.55, 9.99, 'ecmwf_ifs', { days: 14 }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a?.days).toHaveLength(15);
    // A shorter view is trimmed, the shared request stays complete
    expect(b?.days).toHaveLength(14);
    expect(b?.plume?.time).toHaveLength(14 * 24);

    // After that from the cache, also for other day counts
    await WeatherService.fetchEnsembleData(53.55, 9.99, 'ecmwf_ifs', { days: 7 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('trimEnsembleData verändert das Original nicht', () => {
    const data = { model: 'x', label: 'x', supported: true, days: [{}, {}, {}] } as never;
    const trimmed = trimEnsembleData(data, 2);
    expect(trimmed.days).toHaveLength(2);
    expect((data as { days: unknown[] }).days).toHaveLength(3);
  });
});

describe('Cache-Roundtrip', () => {
  it('NaN bleibt NaN und wird nicht zu 0', () => {
    const data = {
      ...controlRun(12),
      hourly: {
        time: [DAY, new Date(DAY.getTime() + 3600_000)],
        liftedIndex: new Float32Array([NaN, -2]),
        thunderstormProbability: new Float32Array([NaN, 30]),
      },
    } as unknown as WeatherData;

    const restored = restoreWeatherDataFromCache(JSON.parse(JSON.stringify(prepareWeatherDataForCache(data))));

    expect(Number.isNaN(restored.hourly.liftedIndex![0])).toBe(true);
    expect(restored.hourly.liftedIndex![1]).toBe(-2);
    expect(Number.isNaN(restored.hourly.thunderstormProbability![0])).toBe(true);
    expect(restored.hourly.thunderstormProbability![1]).toBe(30);
  });
});
