import { describe, it, expect } from 'vitest';
import type { WeatherData } from './types';
import {
  buildSkyScene,
  celestialPosition,
  moonLitPath,
  SKY_CLOUD_RGB,
  SKY_SCENE_KEYS,
  SKY_STOPS,
  skySceneFor,
  type SkySceneInput,
} from './skyScene';

/** Local Berlin time (standard time, UTC+1) on October 26, 2026. */
function local(hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 9, 26, hour - 1, minute));
}

const SUNRISE = local(7, 6);
const SUNSET = local(16, 48);

function input(overrides: Partial<SkySceneInput> = {}): SkySceneInput {
  return {
    time: local(12),
    isDay: true,
    cloudCover: 10,
    precipitation: 0,
    snowfall: 0,
    weatherCode: 1,
    thunderstormProbability: 0,
    sunrise: SUNRISE,
    sunset: SUNSET,
    recentPrecipitation: 0,
    ...overrides,
  };
}

function luminance(hex: string, alphaWhite = 0): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [r, g, b] = channels.map((c) => {
    const blended = (255 * alphaWhite + c * (1 - alphaWhite)) / 255;
    return blended <= 0.03928 ? blended / 12.92 : ((blended + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('SKY_STOPS', () => {
  it('hält für weißen Text mit 85 % Deckkraft auf jeder Stufe 4.5:1', () => {
    for (const key of SKY_SCENE_KEYS) {
      for (const stop of SKY_STOPS[key]) {
        const bg = luminance(stop);
        const text = luminance(stop, 0.85);
        const ratio = (text + 0.05) / (bg + 0.05);
        expect(ratio, `${key} ${stop}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('buildSkyScene', () => {
  it('zeigt am klaren Mittag Sonne ohne Sterne', () => {
    const scene = buildSkyScene(input());
    expect(scene.key).toBe('clear');
    expect(scene.sun).toBe(1);
    expect(scene.sunLow).toBe(false);
    expect(scene.stars).toBe(0);
  });

  it('stuft den Tag nach Bewölkung ab', () => {
    expect(buildSkyScene(input({ cloudCover: 50 })).key).toBe('partly');
    expect(buildSkyScene(input({ cloudCover: 90 })).key).toBe('overcast');
  });

  it('erkennt Gewitter am Wettercode und an der Gewitterwahrscheinlichkeit', () => {
    expect(buildSkyScene(input({ weatherCode: 95, precipitation: 3 })).key).toBe('storm');
    expect(buildSkyScene(input({ thunderstormProbability: 70 })).key).toBe('storm');
  });

  it('zieht Schnee dem Regen vor', () => {
    expect(buildSkyScene(input({ precipitation: 1, snowfall: 0.8 })).key).toBe('snow');
    expect(buildSkyScene(input({ weatherCode: 73 })).key).toBe('snow');
  });

  it('zeigt Regen ab 0,1 mm/h oder mit Regencode', () => {
    expect(buildSkyScene(input({ precipitation: 0.4 })).key).toBe('rain');
    expect(buildSkyScene(input({ weatherCode: 61 })).key).toBe('rain');
    expect(buildSkyScene(input({ precipitation: 0.05 })).key).toBe('clear');
  });

  it('erkennt Nebel', () => {
    expect(buildSkyScene(input({ weatherCode: 45 })).key).toBe('fog');
  });

  it('färbt die Stunde vor Sonnenuntergang golden und lässt die Sonne sinken', () => {
    const scene = buildSkyScene(input({ time: local(16) }));
    expect(scene.key).toBe('golden');
    expect(scene.sunLow).toBe(true);
  });

  it('bleibt bei dichten Wolken vor Sonnenuntergang grau', () => {
    expect(buildSkyScene(input({ time: local(16), cloudCover: 90 })).key).toBe('overcast');
  });

  it('zeigt kurz nach Sonnenuntergang die Dämmerung mit Mond', () => {
    const scene = buildSkyScene(input({ time: local(17), isDay: false }));
    expect(scene.key).toBe('dusk');
    expect(scene.moon).toBeGreaterThan(0);
  });

  it('zeigt um den Sonnenaufgang das Morgenrot', () => {
    expect(buildSkyScene(input({ time: local(7), isDay: false })).key).toBe('dawn');
    expect(buildSkyScene(input({ time: local(8) })).key).toBe('clear');
  });

  it('zeigt nachts Sterne, die mit Wolken verblassen', () => {
    const clear = buildSkyScene(input({ time: local(22), isDay: false, cloudCover: 0 }));
    const hazy = buildSkyScene(input({ time: local(22), isDay: false, cloudCover: 50 }));
    const cloudy = buildSkyScene(input({ time: local(22), isDay: false, cloudCover: 90 }));
    expect(clear.key).toBe('night');
    expect(clear.stars).toBe(1);
    expect(hazy.stars).toBeLessThan(clear.stars);
    expect(cloudy.key).toBe('nightCloudy');
    expect(cloudy.stars).toBeLessThan(hazy.stars);
  });

  it('zeigt einen Regenbogen, wenn nach Regen die Sonne scheint', () => {
    expect(buildSkyScene(input({ recentPrecipitation: 1.2, cloudCover: 40 })).rainbow).toBe(true);
    expect(buildSkyScene(input({ recentPrecipitation: 1.2, precipitation: 0.5 })).rainbow).toBe(false);
    expect(buildSkyScene(input({ recentPrecipitation: 0.1 })).rainbow).toBe(false);
    expect(
      buildSkyScene(input({ time: local(22), isDay: false, recentPrecipitation: 2 })).rainbow,
    ).toBe(false);
  });

  it('kommt ohne Sonnenzeiten aus', () => {
    const scene = buildSkyScene(input({ sunrise: null, sunset: null, time: local(16) }));
    expect(scene.key).toBe('clear');
  });
});

describe('celestialPosition', () => {
  it('führt die Sonne von Aufgang bis Untergang über den Himmel', () => {
    const rise = celestialPosition(SUNRISE, SUNRISE, SUNSET, true);
    const noon = celestialPosition(local(11, 57), SUNRISE, SUNSET, true);
    const set = celestialPosition(SUNSET, SUNRISE, SUNSET, true);
    expect(rise).toMatchObject({ body: 'sun', progress: 0 });
    expect(rise.altitude).toBeCloseTo(0, 5);
    expect(noon.progress).toBeCloseTo(0.5, 5);
    expect(noon.altitude).toBeCloseTo(1, 5);
    expect(set.progress).toBe(1);
    expect(set.altitude).toBeCloseTo(0, 5);
  });

  it('zeigt nachts den Mond, vor und nach Mitternacht auf demselben Bogen', () => {
    const evening = celestialPosition(local(22), SUNRISE, SUNSET, false);
    const morning = celestialPosition(local(3), SUNRISE, SUNSET, false);
    expect(evening.body).toBe('moon');
    expect(morning.body).toBe('moon');
    expect(evening.progress).toBeGreaterThan(0);
    expect(evening.progress).toBeLessThan(0.5);
    expect(morning.progress).toBeGreaterThan(0.5);
    expect(morning.progress).toBeLessThan(1);
  });

  it('steht ohne Sonnenzeiten oben und richtet sich nach Tag oder Nacht', () => {
    expect(celestialPosition(local(12), null, null, true)).toEqual({ body: 'sun', progress: 0.5, altitude: 1 });
    expect(celestialPosition(local(12), null, null, false).body).toBe('moon');
    expect(celestialPosition(local(12), SUNSET, SUNRISE, true).progress).toBe(0.5);
  });
});

describe('skySceneFor', () => {
  it('nimmt Sonnenzeiten des Tages und den Regen der beiden Stunden davor', () => {
    const time = Array.from({ length: 24 }, (_, h) => local(h));
    const precipitation = new Float32Array(24);
    precipitation[13] = 0.8;
    precipitation[14] = 0.6;
    const weatherData = {
      hourly: { time, precipitation },
      daily: { sunrise: [SUNRISE], sunset: [SUNSET] },
    } as unknown as WeatherData;
    const snapshot = { time: local(15), snowfall: 0, weatherCode: 2 } as WeatherData['current'];

    const scene = skySceneFor(
      weatherData,
      snapshot,
      { isDay: true, cloudCover: 40, precipitation: 0, thunderstormProbability: 0 },
      15,
      0,
    );
    expect(scene.key).toBe('partly');
    expect(scene.rainbow).toBe(true);
  });
});

describe('moonLitPath', () => {
  it('zeichnet bei Neumond nichts und bei Vollmond die ganze Scheibe', () => {
    expect(moonLitPath(0, true)).toBe('');
    expect(moonLitPath(1.5, false)).toBe('');
    expect(moonLitPath(100, true)).toBe('M16 3A13 13 0 1 1 16 29A13 13 0 1 1 16 3Z');
  });

  it('beleuchtet zunehmend die rechte, abnehmend die linke Seite', () => {
    // Half moon: the shadow boundary is a straight line (rx 0)
    expect(moonLitPath(50, true)).toBe('M16 3A13 13 0 0 1 16 29A0.00 13 0 0 1 16 3Z');
    expect(moonLitPath(50, false)).toBe('M16 3A13 13 0 0 0 16 29A0.00 13 0 0 0 16 3Z');
  });

  it('wölbt die Schattengrenze je nach Phase', () => {
    // Crescent: the boundary bulges toward the lit side; almost full: toward the dark one
    expect(moonLitPath(25, true)).toBe('M16 3A13 13 0 0 1 16 29A6.50 13 0 0 0 16 3Z');
    expect(moonLitPath(75, true)).toBe('M16 3A13 13 0 0 1 16 29A6.50 13 0 0 1 16 3Z');
  });
});

describe('SKY_CLOUD_RGB', () => {
  it('kennt jede Szene als RGB-Tripel', () => {
    for (const key of SKY_SCENE_KEYS) expect(SKY_CLOUD_RGB[key]).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
  });
});
