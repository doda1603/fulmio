import { describe, it, expect } from 'vitest';
import { generateDailySummary, getWeatherDescription } from './descriptions';
import { STORM_GUST_KMH } from './icons';
import { DAY_KEYS, makeData as makeShareData, setHours as setShareHours } from './__tests__/shareTestData';
import { zonedMidnight } from './utils';

const hour = (rain: number, probability: number) =>
  getWeatherDescription({
    isDay: true,
    cloudCover: 90,
    precipitation: rain,
    precipitationProbability: probability,
    rain,
    showers: 0,
    snowfall: 0,
    temperature: 15,
    windSpeed: 5,
    windGusts: 10,
    includeWindInDescription: false,
  });

describe('getWeatherDescription rain intensity (DWD)', () => {
  it('does not call 3 mm/h at 80 % heavy rain', () => {
    expect(hour(3, 80)).not.toBe('Starker Regen');
    expect(hour(3, 80)).toBe('Anhaltender Regen');
  });

  it('calls 12 mm/h heavy rain', () => {
    expect(hour(12, 80)).toBe('Starker Regen');
  });

  it('uses the DWD limits 2.5 and 10 mm/h', () => {
    expect(hour(2.49, 80)).not.toBe('Anhaltender Regen');
    expect(hour(2.5, 80)).toBe('Anhaltender Regen');
    expect(hour(9.99, 80)).toBe('Anhaltender Regen');
    expect(hour(10, 80)).toBe('Starker Regen');
  });
});

describe('generateDailySummary: Niederschlag nach Art und Verlauf', () => {
  /** Tuesday (day 1) with daily total and risk */
  function dayWith(setup: (data: ReturnType<typeof makeShareData>) => void, sum: number, prob = 90) {
    const data = makeShareData();
    data.daily.precipitationSum![1] = sum;
    data.daily.precipitationProbabilityMax![1] = prob;
    setup(data);
    return generateDailySummary(data, 1);
  }

  it('nennt Regen mit Tageszeit und Menge in einem eigenen Satz', () => {
    const text = dayWith((d) => setShareHours(d, 1, 14, 18, { rain: 1.5 }), 6);
    expect(text).toMatch(/^Am Dienstag kalt bei nur 8° und stark bewölkt mit wenig Sonne\. Regen am Nachmittag, 6 mm\.$/);
  });

  it('nennt den Wochentag des Orts, egal in welcher Zeitzone das Gerät ist', () => {
    for (const timezone of ['Pacific/Kiritimati', 'Asia/Tokyo', 'Pacific/Pago_Pago']) {
      const text = dayWith((d) => {
        d.location.timezone = timezone;
        d.daily.time[1] = zonedMidnight(DAY_KEYS[1], timezone);
      }, 0, 10);
      expect(text).toMatch(/^Am Dienstag /);
    }
  });

  it('beschreibt den Wechsel von Schnee zu Regen', () => {
    const text = dayWith((d) => {
      setShareHours(d, 1, 6, 12, { snow: 1, temp: -2 });
      setShareHours(d, 1, 12, 18, { rain: 1, temp: 4 });
    }, 12);
    expect(text).toMatch(/ Erst Schnee, ab Mittag Regen, zusammen 12 mm\.$/);
  });

  it('nennt Schneefall mit Zentimetern', () => {
    const text = dayWith((d) => {
      d.daily.snowfallSum![1] = 6;
      setShareHours(d, 1, 0, 24, { snow: 0.3, temp: -3 });
    }, 4);
    expect(text).toMatch(/ Schneefall, 6 cm\.$/);
  });

  it('warnt bei gefrierendem Regen vor Glätte', () => {
    const text = dayWith((d) => setShareHours(d, 1, 6, 9, { rain: 0.5, temp: 2, code: 66 }), 1.5);
    expect(text).toMatch(/ Gefrierender Regen am Morgen, Glättegefahr\.$/);
  });

  it('schweigt bei trockenen Stunden und kleinem Risiko', () => {
    expect(dayWith(() => {}, 0, 10)).toMatch(/^Am Dienstag kalt bei nur 8° und stark bewölkt mit wenig Sonne\.$/);
  });

  it('nimmt ohne Stundenwerte die Tageswerte', () => {
    const data = makeShareData();
    data.daily.precipitationSum![1] = 7;
    data.daily.precipitationProbabilityMax![1] = 90;
    data.hourly.precipitation = null;
    data.hourly.thunderstormProbability = null;
    expect(generateDailySummary(data, 1)).toMatch(/ Regen, 7 mm\.$/);
  });
});

describe('generateDailySummary: Wind passt zum Tagessymbol', () => {
  const windy = (gusts: number) => {
    const data = makeShareData();
    data.daily.windGustsMax![1] = gusts;
    return generateDailySummary(data, 1);
  };

  it('spricht genau ab der Schwelle des Symbols von Sturm', () => {
    expect(windy(STORM_GUST_KMH - 1)).toContain('kräftige Böen bis 64 km/h');
    expect(windy(STORM_GUST_KMH)).toContain('Sturmböen bis 65 km/h');
    expect(windy(95)).toContain('schwere Sturmböen bis 95 km/h');
  });
});
