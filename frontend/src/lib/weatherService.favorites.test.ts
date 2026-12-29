import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeatherService } from './weatherService';

vi.mock('./authService', () => ({ authService: {} }));

/** Response from Open-Meteo for one place, times as Unix seconds. */
function place(overrides: Record<string, unknown> = {}) {
  return {
    timezone: 'America/Los_Angeles',
    current: {
      temperature_2m: 18.2,
      is_day: 1,
      cloud_cover: 12,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      weather_code: 1,
    },
    daily: {
      temperature_2m_max: [20.4],
      temperature_2m_min: [12.6],
      sunrise: [1794668400],
      sunset: [1794705600],
    },
    ...overrides,
  };
}

describe('fetchFavoritesWeatherBatch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fragt alle Orte in einem Abruf mit Wettercode, Sonnenzeiten und Zeitzone ab', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify([place(), place()])));
    vi.stubGlobal('fetch', fetchMock);

    await WeatherService.fetchFavoritesWeatherBatch([
      { lat: 34.0522, lon: -118.2437 },
      { lat: 53.5511, lon: 9.9937 },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get('latitude')).toBe('34.0522,53.5511');
    expect(url.searchParams.get('current')).toContain('weather_code');
    expect(url.searchParams.get('daily')).toBe('temperature_2m_max,temperature_2m_min,sunrise,sunset');
    expect(url.searchParams.get('timezone')).toBe('auto');
    expect(url.searchParams.get('timeformat')).toBe('unixtime');
  });

  it('liefert je Ort, was die Himmelskarte braucht', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(place()))),
    );

    const result = await WeatherService.fetchFavoritesWeatherBatch([{ lat: 34.0522, lon: -118.2437 }]);
    const data = result.get('34.0522_-118.2437');

    expect(data?.timezone).toBe('America/Los_Angeles');
    expect(data?.current?.weatherCode).toBe(1);
    expect(data?.current?.isDay).toBe(true);
    expect(data?.daily?.sunrise).toEqual(new Date(1794668400 * 1000));
    expect(data?.daily?.sunset).toEqual(new Date(1794705600 * 1000));
    expect(data?.daily?.temperatureMax).toBe(20.4);
  });

  it('kommt ohne Sonnenzeiten und Wettercode aus', async () => {
    const bare = place({ timezone: undefined, daily: { temperature_2m_max: [5], temperature_2m_min: [1] } });
    delete (bare.current as Record<string, unknown>).weather_code;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(bare))),
    );

    const data = (await WeatherService.fetchFavoritesWeatherBatch([{ lat: 1, lon: 2 }])).get('1.0000_2.0000');

    expect(data?.current?.weatherCode).toBeNull();
    expect(data?.daily?.sunrise).toBeNull();
    expect(data?.daily?.sunset).toBeNull();
    expect(data?.timezone).toBeUndefined();
  });
});
