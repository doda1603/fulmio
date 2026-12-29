import { describe, it, expect } from 'vitest';
import {
  FOG_VISIBILITY_M,
  STORM_GUST_KMH,
  fogVisibilityAt,
  getWeatherIconPng,
  hourAlertParams,
  isAlertIcon,
  isStormWind,
} from './icons';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getWeatherDescription } from './descriptions';
import { weatherIconSrc } from './utils';
import type { WeatherData, WeatherIconParams } from './types';

const icon = (params: Partial<WeatherIconParams>) =>
  getWeatherIconPng({ isDay: true, cloudCover: 90, temperature: 12, ...params });

const describeSlot = (params: Partial<WeatherIconParams>) =>
  getWeatherDescription({
    isDay: true,
    cloudCover: 90,
    temperature: 12,
    includeWindInDescription: false,
    ...params,
  });

const rainy = { precipitation: 3, rain: 3, precipitationProbability: 90 };
const snowy = { precipitation: 2, snowfall: 2, precipitationProbability: 90, temperature: -3 };

describe('Sturm im Wettersymbol', () => {
  it('zeigt ab 65 km/h Böen Sturm, darunter nicht', () => {
    expect(icon({ windGusts: STORM_GUST_KMH })).toBe('/weathericons/sturm.svg');
    expect(icon({ windGusts: STORM_GUST_KMH - 1 })).toBe('/weathericons/day_cloud.svg');
  });

  it('zählt auch den Mittelwind ab 62 km/h', () => {
    expect(isStormWind(62, null)).toBe(true);
    expect(isStormWind(61, 64)).toBe(false);
    expect(isStormWind(null, null)).toBe(false);
    expect(isStormWind(Number.NaN, Number.NaN)).toBe(false);
  });

  it('behält Regen und Schnee im Sturmsymbol', () => {
    expect(icon({ ...rainy, windGusts: 80 })).toBe('/weathericons/sturm_rain.svg');
    expect(icon({ ...snowy, windGusts: 80 })).toBe('/weathericons/sturm_snow.svg');
  });

  it('gilt auch bei Sonne und nachts', () => {
    expect(icon({ cloudCover: 5, windGusts: 90 })).toBe('/weathericons/sturm.svg');
    expect(icon({ isDay: false, cloudCover: 5, windGusts: 90 })).toBe('/weathericons/sturm.svg');
  });

  it('lässt Gewitter vor Sturm stehen', () => {
    expect(icon({ ...rainy, windGusts: 90, thunderstormProbability: 70 })).toBe('/weathericons/thunder.svg');
  });

  it('nennt Sturm auch im Text, mit und ohne Niederschlag', () => {
    expect(describeSlot({ windGusts: 80 })).toBe('Stürmisch');
    expect(describeSlot({ ...rainy, windGusts: 80 })).toBe('Stürmisch, anhaltender Regen');
    expect(describeSlot({ ...rainy, windGusts: 80, thunderstormProbability: 60 })).toBe('Stürmisch, Gewitter möglich');
    expect(describeSlot({ ...rainy, windGusts: STORM_GUST_KMH - 1 })).toBe('Anhaltender Regen');
  });
});

describe('Nebel im Wettersymbol', () => {
  it('zeigt unter 1 km Sicht Nebel', () => {
    expect(icon({ visibility: FOG_VISIBILITY_M - 1 })).toBe('/weathericons/nebel.svg');
    expect(icon({ visibility: FOG_VISIBILITY_M })).toBe('/weathericons/day_cloud.svg');
    expect(icon({ isDay: false, visibility: 300 })).toBe('/weathericons/nebel_night.svg');
  });

  it('zeigt bei Regen und Schnee den Niederschlag statt Nebel', () => {
    expect(icon({ ...rainy, visibility: 400 })).toBe('/weathericons/rain.svg');
    expect(icon({ ...snowy, snowfall: 0.5, visibility: 400 })).toBe('/weathericons/day_snow.svg');
  });

  it('weicht an Tagen mit viel gemeldeter Sonne dem Sonnensymbol', () => {
    const day = { cloudCover: 40, visibility: 400, daylightHours: 9 };
    expect(icon({ ...day, sunshineHours: 0.5 })).toBe('/weathericons/nebel.svg');
    expect(icon({ ...day, sunshineHours: 5 })).not.toContain('nebel');
  });

  it('ignoriert fehlende Sichtwerte', () => {
    expect(icon({ visibility: null })).toBe('/weathericons/day_cloud.svg');
    expect(icon({ visibility: Number.NaN })).toBe('/weathericons/day_cloud.svg');
  });

  it('nennt Nebel auch im Text', () => {
    expect(describeSlot({ visibility: 600 })).toBe('Nebel');
    expect(describeSlot({ visibility: 150 })).toBe('Dichter Nebel');
    expect(describeSlot({ ...rainy, visibility: 600 })).toBe('Anhaltender Regen');
  });
});

describe('Gewitter im Wettersymbol', () => {
  it('zeigt Gewitter bei hoher Gewitterwahrscheinlichkeit, viel CAPE mit Regen oder Blitzpotenzial', () => {
    expect(icon({ thunderstormProbability: 60 })).toBe('/weathericons/thunder.svg');
    expect(icon({ rain: 1, precipitation: 1, cape: 900 })).toBe('/weathericons/thunder.svg');
    expect(icon({ lightningPotential: 0.7 })).toBe('/weathericons/thunder.svg');
  });

  it('rät kein Gewitter aus Regen, Wolken und Böen', () => {
    // Previously 70 % rain risk, dense clouds and 25 km/h gusts were enough for the thunderstorm icon
    const frontalRain = { ...rainy, windGusts: 45, cape: 100, liftedIndex: 2, thunderstormProbability: 5 };
    expect(icon(frontalRain)).toBe('/weathericons/rain.svg');
    expect(icon({ ...rainy, windGusts: 45 })).toBe('/weathericons/rain.svg');
    expect(describeSlot(frontalRain)).toBe('Anhaltender Regen');
  });
});

describe('Stufen und Nachtvarianten', () => {
  const wet = (mm: number) => ({ precipitation: mm, rain: mm, precipitationProbability: 100 });

  it('zeigt Regen in drei Stufen: Niesel, leicht, kräftig', () => {
    expect(icon(wet(0.2))).toBe('/weathericons/drizzle.svg');
    expect(icon(wet(0.3))).toBe('/weathericons/rainy.svg');
    expect(icon(wet(2.4))).toBe('/weathericons/rainy.svg');
    expect(icon(wet(2.5))).toBe('/weathericons/rain.svg');
    expect(icon({ ...wet(0.2), isDay: false })).toBe('/weathericons/night_drizzle.svg');
    expect(icon({ ...wet(1), isDay: false })).toBe('/weathericons/night_rainy.svg');
    expect(icon({ ...wet(5), isDay: false })).toBe('/weathericons/night_raining.svg');
  });

  it('bleibt bei Niesel, wenn nur das Regenrisiko für Regen spricht', () => {
    // Day with 60 % risk and 0 mm: previously the icon for heavy rain
    const day = { precipitationProbability: 60, sunshineHours: 0.2, daylightHours: 9 };
    expect(icon(day)).toBe('/weathericons/drizzle.svg');
  });

  it('misst Tage an der Tagessumme', () => {
    const day = { precipitationProbability: 90, sunshineHours: 0.2, daylightHours: 9 };
    expect(icon({ ...day, precipitation: 0.8, rain: 0.8 })).toBe('/weathericons/drizzle.svg');
    expect(icon({ ...day, precipitation: 2, rain: 2 })).toBe('/weathericons/rainy.svg');
    expect(icon({ ...day, precipitation: 6, snowfall: 6, temperature: -2 })).toBe('/weathericons/day_snow.svg');
    expect(icon({ ...day, precipitation: 12, snowfall: 12, temperature: -2 })).toBe('/weathericons/snow_heavy.svg');
  });

  it('zeigt starken Schneefall ab 1 cm je Stunde', () => {
    expect(icon({ ...snowy, snowfall: 0.9 })).toBe('/weathericons/day_snow.svg');
    expect(icon({ ...snowy, snowfall: 1 })).toBe('/weathericons/snow_heavy.svg');
    expect(icon({ ...snowy, snowfall: 1.5, isDay: false })).toBe('/weathericons/night_snow_heavy.svg');
  });

  it('zeigt gefrierenden Regen nur mit passendem Wettercode und Niederschlag', () => {
    const freezing = { ...wet(0.6), temperature: -1, weatherCode: 66 };
    expect(icon(freezing)).toBe('/weathericons/freezing_rain.svg');
    expect(icon({ ...freezing, weatherCode: 61 })).not.toContain('freezing');
    expect(icon({ temperature: -1, weatherCode: 66 })).not.toContain('freezing');
    expect(icon({ ...freezing, windGusts: 80 })).toBe('/weathericons/sturm_rain.svg');
  });

  it('hat für Gewitter und Nebel eine Nachtvariante', () => {
    expect(icon({ isDay: false, thunderstormProbability: 70 })).toBe('/weathericons/thunder_night.svg');
    expect(icon({ isDay: false, visibility: 300 })).toBe('/weathericons/nebel_night.svg');
  });
});

describe('weatherIconSrc', () => {
  it('wählt den Farbsatz für Himmel oder Karte', () => {
    expect(weatherIconSrc('/weathericons/rain.svg')).toBe('/weathericons/rain.svg');
    expect(weatherIconSrc('/weathericons/rain.svg', 'sky')).toBe('/weathericons/sky/rain.svg');
    expect(weatherIconSrc('/weathericons/sky/rain.svg', 'sky')).toBe('/weathericons/sky/rain.svg');
    expect(weatherIconSrc('⛈️', 'sky')).toBe('/weathericons/sky/thunder.svg');
    expect(weatherIconSrc(null)).toBe('/weathericons/day_cloud.svg');
  });

  it('kennt jede Datei, die die Auswahl liefern kann, in beiden Farbsätzen', () => {
    const source = readFileSync(join(__dirname, 'icons.ts'), 'utf8') + readFileSync(join(__dirname, 'dailyIcons.ts'), 'utf8');
    const names = new Set([...source.matchAll(/'\/weathericons\/([a-z_]+)\.svg'/g)].map((m) => m[1]));
    expect(names.size).toBeGreaterThan(25);
    const dir = join(__dirname, '..', '..', '..', 'public', 'weathericons');
    for (const name of names) {
      expect(existsSync(join(dir, `${name}.svg`)), `${name}.svg`).toBe(true);
      expect(existsSync(join(dir, 'sky', `${name}.svg`)), `sky/${name}.svg`).toBe(true);
    }
  });
});

describe('isAlertIcon', () => {
  it('erkennt Gewitter, Sturm und Nebel', () => {
    for (const name of ['thunder', 'thunder_night', 'nebel', 'nebel_night', 'sturm', 'sturm_rain', 'sturm_snow']) {
      expect(isAlertIcon(`/weathericons/${name}.svg`)).toBe(true);
    }
    for (const name of ['rain', 'sunny', 'day_sunny_cloud', 'night_snow']) {
      expect(isAlertIcon(`/weathericons/${name}.svg`)).toBe(false);
    }
  });
});

describe('fogVisibilityAt', () => {
  const data = {
    hourly: {
      visibility: Float32Array.of(400, 400, 400, 20000, Number.NaN),
      humidity: Float32Array.of(98, 61, Number.NaN, 61, 98),
    },
  } as unknown as WeatherData;

  it('lässt niedrige Sicht bei feuchter Luft und ohne Feuchtewert stehen', () => {
    expect(fogVisibilityAt(data, 0)).toBe(400);
    expect(fogVisibilityAt(data, 2)).toBe(400);
  });

  it('zählt niedrige Sicht bei trockener Luft nicht als Nebel', () => {
    expect(fogVisibilityAt(data, 1)).toBe(FOG_VISIBILITY_M);
    expect(fogVisibilityAt(data, 3)).toBe(20000);
  });

  it('ist ohne Sichtwert oder Stunde null', () => {
    expect(fogVisibilityAt(data, 4)).toBeNull();
    expect(fogVisibilityAt(data, -1)).toBeNull();
  });
});

describe('hourAlertParams', () => {
  const data = {
    hourly: {
      windSpeed: Float32Array.of(20, 30),
      windGusts: Float32Array.of(40, 70),
      visibility: Float32Array.of(20000, Number.NaN),
      thunderstormProbability: null,
      cape: Float32Array.of(0, 900),
      liftedIndex: undefined,
    },
  } as unknown as WeatherData;

  it('liest die Werte der Stunde und macht aus fehlenden null', () => {
    expect(hourAlertParams(data, 1)).toEqual({
      windSpeed: 30,
      windGusts: 70,
      visibility: null,
      thunderstormProbability: null,
      cape: 900,
      liftedIndex: null,
    });
  });

  it('liefert ohne passende Stunde nur null', () => {
    expect(Object.values(hourAlertParams(data, -1)).every((v) => v === null)).toBe(true);
  });
});
