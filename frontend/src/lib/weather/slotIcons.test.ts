import { describe, it, expect } from 'vitest';
import type { WeatherData } from './types';
import { buildConditions, getNowIcon } from './currentConditions';
import { buildHourlyOnly } from './hourlyMiniTimeline';
import {
  SLOT_WET_MM,
  getHourIcon,
  getQuarterIcon,
  hourIconParams,
  lightningPotentialAt,
  lightningPotentialIn,
  slotPrecipProbability,
} from './slotIcons';

const START = Date.UTC(2026, 10, 15, 6, 0);
const HOUR = 3600_000;
const QUARTER = 900_000;

/** 48 hours from 06:00 UTC on November 15, daytime, overcast, dry, 10 °C; quarter hours for the first 6 hours. */
function makeData(): WeatherData {
  const time = Array.from({ length: 48 }, (_, i) => new Date(START + i * HOUR));
  const quarters = Array.from({ length: 24 }, (_, i) => new Date(START + i * QUARTER));
  const hf = (v: number) => new Float32Array(time.length).fill(v);
  const qf = (v: number) => new Float32Array(quarters.length).fill(v);
  return {
    location: { latitude: 48, longitude: 7.8, elevation: 280, timezone: 'UTC', timezoneAbbreviation: 'UTC' },
    current: {
      time: new Date(START),
      temperature: 10,
      humidity: 70,
      isDay: true,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 90,
      windSpeed: 10,
      windDirection: 225,
      windGusts: 20,
      surfacePressure: 1012,
      weatherCode: 3,
    },
    hourly: {
      time,
      temperature: hf(10),
      humidity: hf(70),
      precipitationProbability: hf(5),
      precipitation: hf(0),
      rain: hf(0),
      showers: hf(0),
      snowfall: hf(0),
      cloudCover: hf(90),
      windSpeed: hf(10),
      windGusts: hf(20),
      isDay: hf(1),
    },
    minutely15: {
      time: quarters,
      temperature: qf(10),
      precipitation: qf(0),
      rain: qf(0),
      snowfall: qf(0),
      windSpeed: qf(10),
      windGusts: qf(20),
      lightningPotential: qf(0),
      isDay: qf(1),
    },
    daily: { time: [] },
  } as unknown as WeatherData;
}

function setHour(data: WeatherData, i: number, mm: number, probability: number) {
  data.hourly.precipitation![i] = mm;
  data.hourly.rain![i] = mm;
  data.hourly.precipitationProbability![i] = probability;
}

describe('slotPrecipProbability', () => {
  it('ist ab 0,05 mm nass, darunter trocken', () => {
    expect(slotPrecipProbability(SLOT_WET_MM)).toBe(100);
    expect(slotPrecipProbability(0.02, 0.04)).toBe(0);
    expect(slotPrecipProbability(0, 0.3)).toBe(100);
    expect(slotPrecipProbability(null, undefined, Number.NaN)).toBe(0);
  });
});

describe('getHourIcon', () => {
  it('zeigt keinen Regen über einer trockenen Stunde, auch bei hohem Regenrisiko', () => {
    // Bergen, November 15, 2026: eleven hours with 0.0 mm at 60 to 100 % risk
    const data = makeData();
    setHour(data, 3, 0, 98);
    expect(getHourIcon(data, 3)).toBe('/weathericons/day_cloud.svg');
  });

  it('zeigt Regen über einer nassen Stunde, auch bei niedrigem Regenrisiko', () => {
    const data = makeData();
    setHour(data, 3, 1, 47);
    expect(getHourIcon(data, 3)).toBe('/weathericons/rainy.svg');
  });

  it('zeigt Schnee nach der Menge', () => {
    const data = makeData();
    data.hourly.precipitation![3] = 1;
    data.hourly.snowfall![3] = 0.7;
    data.hourly.temperature![3] = -2;
    data.hourly.precipitationProbability![3] = 20;
    expect(getHourIcon(data, 3)).toBe('/weathericons/day_snow.svg');
  });

  it('zeigt Sturm, Nebel und Gewitter aus den Werten der Stunde', () => {
    const data = makeData();
    data.hourly.windGusts![1] = 70;
    data.hourly.visibility = new Float32Array(48).fill(20000);
    data.hourly.visibility[2] = 300;
    data.hourly.humidity![2] = 97;
    data.hourly.thunderstormProbability = new Float32Array(48).fill(0);
    data.hourly.thunderstormProbability[4] = 80;
    expect(getHourIcon(data, 1)).toBe('/weathericons/sturm.svg');
    expect(getHourIcon(data, 2)).toBe('/weathericons/nebel.svg');
    expect(getHourIcon(data, 4)).toBe('/weathericons/thunder.svg');
  });

  it('lässt eine Ansicht eigene Werte samt Risiko-Schwelle vorgeben (Ensemble)', () => {
    const data = makeData();
    const ensemble = { precipitation: 0.3, rain: 0.3 };
    expect(getHourIcon(data, 3, { ...ensemble, precipitationProbability: 30 })).toBe('/weathericons/day_cloud.svg');
    expect(getHourIcon(data, 3, { ...ensemble, precipitationProbability: 80 })).toBe('/weathericons/rainy.svg');
  });

  it('liefert ohne passende Stunde ein Symbol aus den aktuellen Werten', () => {
    expect(hourIconParams(makeData(), -1).isDay).toBe(true);
    expect(getHourIcon(makeData(), -1)).toBe('/weathericons/day_cloud.svg');
  });
});

describe('Blitzpotenzial', () => {
  it('nimmt für eine Stunde den höchsten Wert ihrer Viertelstunden', () => {
    const data = makeData();
    data.minutely15!.lightningPotential![6] = 80; // 07:30
    expect(lightningPotentialIn(data, new Date(START + HOUR), HOUR)).toBe(80);
    expect(lightningPotentialIn(data, new Date(START), HOUR)).toBe(0);
    expect(getHourIcon(data, 1)).toBe('/weathericons/thunder.svg');
    expect(getHourIcon(data, 0)).not.toContain('thunder');
  });

  it('überträgt den letzten bekannten Wert nicht auf spätere Stunden', () => {
    const data = makeData();
    data.minutely15!.lightningPotential![23] = 90; // last quarter hour, 11:45
    expect(lightningPotentialIn(data, new Date(START + 5 * HOUR), HOUR)).toBe(90);
    expect(lightningPotentialIn(data, new Date(START + 6 * HOUR), HOUR)).toBeNull();
    expect(lightningPotentialAt(data, new Date(START + 5 * HOUR + 50 * 60_000))).toBe(90);
    expect(lightningPotentialAt(data, new Date(START + 30 * HOUR))).toBeNull();
    expect(getHourIcon(data, 30)).not.toContain('thunder');
  });
});

describe('getQuarterIcon', () => {
  it('nimmt Niederschlag und Böen aus der Viertelstunde, Sicht aus ihrer Stunde', () => {
    const data = makeData();
    data.minutely15!.precipitation![2] = 0.4;
    data.minutely15!.rain![2] = 0.4;
    data.minutely15!.windGusts![5] = 75;
    data.hourly.visibility = new Float32Array(48).fill(20000);
    data.hourly.visibility[2] = 300;
    data.hourly.humidity![2] = 97;
    expect(getQuarterIcon(data, 2)).toBe('/weathericons/rainy.svg');
    expect(getQuarterIcon(data, 5)).toBe('/weathericons/sturm.svg');
    expect(getQuarterIcon(data, 9)).toBe('/weathericons/nebel.svg');
    expect(getQuarterIcon(data, 0)).toBe('/weathericons/day_cloud.svg');
  });
});

describe('dieselbe Stunde, dasselbe Symbol', () => {
  const now = new Date(START + 10 * 60_000);

  it('gilt für die Stundenleiste', () => {
    const data = makeData();
    setHour(data, 2, 0, 95);
    setHour(data, 8, 2, 40);
    data.hourly.windGusts![10] = 80;
    const strip = buildHourlyOnly(data, 24, now);
    for (const point of strip) {
      if (!point.isNow) expect(point.icon).toBe(getHourIcon(data, point.index));
    }
    expect(strip.find((p) => p.index === 10)?.icon).toBe('/weathericons/sturm.svg');
  });

  it('zeigt in der Spalte „Jetzt“ das Symbol der Jetzt-Karte, nicht das der Modellstunde', () => {
    const data = makeData();
    // The model hour is dry, the measurement says it is raining
    Object.assign(data.current, { precipitation: 0.8, rain: 0.8 });
    const expected = buildConditions(data, data.current, 0).icon;
    expect(expected).toMatch(/rain/);
    expect(getNowIcon(data, now)).toBe(expected);
    expect(buildHourlyOnly(data, 24, now)[0].icon).toBe(expected);
    expect(getHourIcon(data, 0)).not.toMatch(/rain/);
  });

  it('zeigt „Jetzt“ wie die laufende Stunde: Menge vor Risiko', () => {
    const data = makeData();
    setHour(data, 0, 0, 95);
    expect(buildConditions(data, data.current, 0).icon).toBe(getHourIcon(data, 0));
    const raining = { ...data.current, precipitation: 0.6, rain: 0.6 };
    data.hourly.precipitationProbability![0] = 20;
    expect(buildConditions(data, raining, 0).icon).toMatch(/rain/);
  });
});
