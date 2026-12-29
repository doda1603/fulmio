import { describe, it, expect } from 'vitest';
import { coldRiskWord, describeDayPrecip, formatPrecipAmount, kindForTemperature, precipKindOfIcon, spokenPrecip, timeWords } from './precipKind';
import { makeData, setHours } from './__tests__/shareTestData';

describe('precipKindOfIcon', () => {
  it('liest die Art aus dem Symbol', () => {
    expect(precipKindOfIcon('/weathericons/sky/rain.svg')).toBe('rain');
    expect(precipKindOfIcon('/weathericons/night_raining.svg')).toBe('rain');
    expect(precipKindOfIcon('/weathericons/day_sunny_rain.svg')).toBe('showers');
    expect(precipKindOfIcon('/weathericons/drizzle.svg')).toBe('drizzle');
    expect(precipKindOfIcon('/weathericons/day_sunny_sleet.svg')).toBe('sleet');
    expect(precipKindOfIcon('/weathericons/snow_heavy.svg')).toBe('snow');
    expect(precipKindOfIcon('/weathericons/sturm_snow.svg')).toBe('snow');
    expect(precipKindOfIcon('/weathericons/sturm_rain.svg')).toBe('rain');
    expect(precipKindOfIcon('/weathericons/freezing_rain.svg')).toBe('freezing');
    expect(precipKindOfIcon('/weathericons/thunder_night.svg')).toBe('thunder');
    expect(precipKindOfIcon('/weathericons/day_sunny_cloud.svg')).toBeNull();
    expect(precipKindOfIcon('/weathericons/sturm.svg')).toBeNull();
  });
});

describe('timeWords', () => {
  it('nennt die Tageszeit in drei Formen', () => {
    expect(timeWords(13)).toEqual({ at: 'am Mittag', from: 'ab Mittag', since: 'von Mittag', until: 'bis zum Mittag' });
    expect(timeWords(15).from).toBe('ab dem Nachmittag');
    expect(timeWords(3).at).toBe('in der Nacht');
  });
});

describe('describeDayPrecip', () => {
  it('meldet trockene Tage nicht', () => {
    expect(describeDayPrecip(makeData(), 1)).toBeNull();
  });

  it('nennt Regen mit seiner Tageszeit', () => {
    const data = makeData();
    setHours(data, 1, 14, 18, { rain: 1.2 });
    const precip = describeDayPrecip(data, 1)!;
    expect(precip.label).toBe('Regen');
    expect(precip.phrase).toBe('Regen am Nachmittag');
    expect(precip.total).toBeCloseTo(4.8, 5);
  });

  it('nennt Regen den ganzen Tag ohne Tageszeit', () => {
    const data = makeData();
    setHours(data, 1, 0, 24, { rain: 1 });
    expect(describeDayPrecip(data, 1)!.phrase).toBe('Regen');
  });

  it('sagt, bis wann oder ab wann es nass ist', () => {
    const morning = makeData();
    setHours(morning, 1, 0, 11, { rain: 1 });
    expect(describeDayPrecip(morning, 1)!.phrase).toBe('Regen bis in den Vormittag');
    const evening = makeData();
    setHours(evening, 1, 15, 24, { rain: 1 });
    expect(describeDayPrecip(evening, 1)!.phrase).toBe('Regen ab dem Nachmittag');
  });

  it('erkennt den Wechsel von Schnee zu Regen', () => {
    const data = makeData();
    setHours(data, 1, 6, 12, { snow: 1, temp: -2 });
    setHours(data, 1, 12, 18, { rain: 1.5, temp: 5 });
    const precip = describeDayPrecip(data, 1)!;
    expect(precip.phases.map((p) => p.family)).toEqual(['snow', 'liquid']);
    expect(precip.label).toBe('Schnee, dann Regen');
    expect(precip.phrase).toBe('erst Schnee, ab Mittag Regen');
  });

  it('nennt Schneeregen beim Namen', () => {
    const data = makeData();
    setHours(data, 2, 8, 16, { rain: 0.6, snow: 0.4, temp: 1 });
    expect(describeDayPrecip(data, 2)!.label).toBe('Schneeregen');
    expect(describeDayPrecip(data, 2)!.phrase).toBe('Schneeregen vom Morgen bis in den Nachmittag');
  });

  it('unterscheidet Schauer und Nieselregen', () => {
    const showers = makeData();
    setHours(showers, 1, 14, 17, { rain: 0.8, cloud: 40 });
    expect(describeDayPrecip(showers, 1)!.phrase).toBe('Schauer am Nachmittag');
    const drizzle = makeData();
    setHours(drizzle, 1, 0, 24, { rain: 0.1 });
    expect(describeDayPrecip(drizzle, 1)!.phrase).toBe('Nieselregen');
  });

  it('übergeht eine kurze Schneeflocke im Regen', () => {
    const data = makeData();
    setHours(data, 1, 6, 20, { rain: 1.5, temp: 4 });
    setHours(data, 1, 9, 10, { snow: 0.2, temp: -1 });
    const precip = describeDayPrecip(data, 1)!;
    expect(precip.hours.some((h) => h.kind === 'snow')).toBe(true);
    expect(precip.families).toEqual(['liquid']);
    expect(precip.phrase).toBe('Regen vom Morgen bis in den Abend');
  });

  it('nennt gefrierenden Regen und Gewitter', () => {
    const freezing = makeData();
    setHours(freezing, 1, 6, 9, { rain: 0.5, temp: 2, code: 66 });
    expect(describeDayPrecip(freezing, 1)!.phrase).toBe('gefrierender Regen am Morgen');
    const thunder = makeData();
    setHours(thunder, 1, 15, 18, { rain: 2, thunder: 70 });
    expect(describeDayPrecip(thunder, 1)!.phrase).toBe('Gewitter am Nachmittag');
  });

  it('nennt drei Arten nacheinander als Abfolge', () => {
    const data = makeData();
    setHours(data, 1, 6, 12, { rain: 1, temp: 4 });
    setHours(data, 1, 12, 18, { rain: 0.6, snow: 0.4, temp: 1 });
    setHours(data, 1, 18, 24, { snow: 1, temp: -2 });
    const precip = describeDayPrecip(data, 1)!;
    expect(precip.alternating).toBe(false);
    expect(precip.phrase).toBe('erst Regen, ab Mittag Schneeregen, ab dem Abend Schnee');
  });

  it('nennt zwei Arten im Hin und Her einen Wechsel', () => {
    const data = makeData();
    setHours(data, 1, 0, 6, { snow: 1, temp: -2 });
    setHours(data, 1, 6, 12, { rain: 0.6, snow: 0.4, temp: 1 });
    setHours(data, 1, 12, 18, { snow: 1, temp: -2 });
    expect(describeDayPrecip(data, 1)!.phrase).toBe('Schnee und Schneeregen im Wechsel');
  });

  it('meldet viele Wechsel als Wechsel', () => {
    const data = makeData();
    setHours(data, 1, 0, 4, { rain: 1, temp: 3 });
    setHours(data, 1, 8, 12, { snow: 1, temp: -2 });
    setHours(data, 1, 14, 18, { rain: 1, temp: 3 });
    setHours(data, 1, 20, 24, { snow: 1, temp: -2 });
    const precip = describeDayPrecip(data, 1)!;
    expect(precip.alternating).toBe(true);
    expect(precip.phrase).toBe('Regen und Schnee im Wechsel');
  });
});

describe('Art und Risiko nach Temperatur', () => {
  it('folgt den Schwellen der Symbole', () => {
    expect(kindForTemperature(-1)).toBe('snow');
    expect(kindForTemperature(1.5)).toBe('sleet');
    expect(kindForTemperature(5)).toBe('rain');
    expect(kindForTemperature(null)).toBe('rain');
    expect(coldRiskWord(-2)).toBe('Schneerisiko');
    expect(coldRiskWord(1)).toBe('Niederschlagsrisiko');
    expect(coldRiskWord(8)).toBeNull();
  });
});

describe('spokenPrecip', () => {
  it('nennt Risiko und Menge, wie sie dastehen', () => {
    expect(spokenPrecip(82.4, 2.31)).toBe(', Regenrisiko 82 Prozent, 2,3 Millimeter');
    expect(spokenPrecip(5, 0.3)).toBe(', 0,3 Millimeter');
    expect(spokenPrecip(40, 0.04)).toBe(', Regenrisiko 40 Prozent');
    expect(spokenPrecip(15, 0, 20)).toBe('');
    expect(spokenPrecip(0, 0, 0)).toBe(', Regenrisiko 0 Prozent');
    expect(spokenPrecip(null, null, 0)).toBe('');
  });
});

describe('formatPrecipAmount', () => {
  it('schreibt Mengen mit Komma, ab 10 mm ganz, unter 0,1 mm gar nicht', () => {
    expect(formatPrecipAmount(0.04)).toBeNull();
    // From here on the hour's icon shows drizzle
    expect(formatPrecipAmount(0.05)).toBe('0,1 mm');
    expect(formatPrecipAmount(null)).toBeNull();
    expect(formatPrecipAmount(0.36)).toBe('0,4 mm');
    expect(formatPrecipAmount(4.25)).toBe('4,3 mm');
    expect(formatPrecipAmount(12.6)).toBe('13 mm');
  });
});
