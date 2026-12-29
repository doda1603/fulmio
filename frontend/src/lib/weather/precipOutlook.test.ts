import { describe, it, expect } from 'vitest';
import { buildPrecipOutlook, stepFamilies } from './precipOutlook';
import { local, makeData, setHours } from './__tests__/shareTestData';

// Without radar and without 15-minute values: sentence and title from the model's hours
const at = (hour: number, minute = 0) => local(0, hour, minute).getTime();

describe('buildPrecipOutlook ohne Radar', () => {
  it('meldet trockene zwei Stunden ohne Art', () => {
    const outlook = buildPrecipOutlook(makeData(), at(10, 30))!;
    expect(outlook.label).toBe('Die nächsten 2 Stunden trocken');
    expect(outlook.noun).toBeNull();
  });

  it('nennt Regen und seinen Beginn', () => {
    const data = makeData();
    setHours(data, 0, 11, 13, { rain: 1 });
    const outlook = buildPrecipOutlook(data, at(10, 30))!;
    expect(outlook.label).toBe('Regen ab 11:00 Uhr · 2,0 mm in 2 Std.');
    expect(outlook.noun).toBe('Regen');
    expect(outlook.icon).toBe('cloud-rain');
  });

  it('nennt Schnee und Schneeregen beim Namen', () => {
    const snow = makeData();
    setHours(snow, 0, 10, 13, { snow: 1, temp: -2 });
    const snowy = buildPrecipOutlook(snow, at(10, 30))!;
    expect(snowy.label).toMatch(/^Schnee jetzt · /);
    expect(snowy.noun).toBe('Schnee');
    expect(snowy.icon).toBe('snowflake');

    const sleet = makeData();
    setHours(sleet, 0, 11, 13, { rain: 0.6, snow: 0.4, temp: 1 });
    expect(buildPrecipOutlook(sleet, at(10, 30))!.label).toMatch(/^Schneeregen ab 11:00 Uhr/);
  });

  it('nennt die Art auch, wenn nur die Viertelstunden nass sind', () => {
    const data = makeData();
    const time = Array.from({ length: 16 }, (_, i) => new Date(at(10) + i * 15 * 60_000));
    data.minutely15 = {
      time,
      precipitation: new Float32Array(time.map((_, i) => (i >= 4 && i < 6 ? 0.2 : 0))),
      precipitationProbability: new Float32Array(time.length).fill(60),
    } as unknown as typeof data.minutely15;
    data.hourly.temperature!.fill(1);
    const outlook = buildPrecipOutlook(data, at(10, 5))!;
    expect(outlook.label).toBe('Schneeregen ab 11:00 Uhr · 0,4 mm in 2 Std.');
    expect(outlook.noun).toBe('Schneeregen');
  });

  it('nennt bei Kälte das Schneerisiko', () => {
    const data = makeData();
    data.hourly.temperature!.fill(-4);
    data.hourly.precipitationProbability![11] = 45;
    expect(buildPrecipOutlook(data, at(10, 30))!.label).toBe('Nächste 2 Stunden wohl trocken · Schneerisiko 45 %');
    const mild = makeData();
    mild.hourly.precipitationProbability![11] = 45;
    expect(buildPrecipOutlook(mild, at(10, 30))!.label).toBe('Nächste 2 Stunden wohl trocken · Regenrisiko 45 %');
  });

  it('nimmt mit Radar dessen Art in den Titel', () => {
    const data = makeData();
    data.precipInsight = { kind: 'raining', isSnow: true, noun: 'Schneeregen' };
    expect(buildPrecipOutlook(data, at(10, 30))!.noun).toBe('Schneeregen');
    data.precipInsight = { kind: 'dry' };
    expect(buildPrecipOutlook(data, at(10, 30))!.noun).toBeNull();
  });
});

describe('stepFamilies', () => {
  const step = (hour: number, minute: number, rateMmH: number) => ({
    time: new Date(at(hour, minute)),
    precipitation: rateMmH / 12,
    rateMmH,
  });

  it('gibt jedem nassen Balken die Art seiner Stunde', () => {
    const data = makeData();
    setHours(data, 0, 10, 12, { rain: 1, temp: 4 });
    setHours(data, 0, 12, 14, { snow: 1, temp: -2 });
    // Hourly values apply up to their timestamp: 10:30 belongs to the hour ending at 11:00
    expect(stepFamilies(data, [step(10, 30, 1), step(12, 30, 1), step(12, 35, 0.05)])).toEqual([
      'liquid',
      'snow',
      null,
    ]);
  });

  it('nimmt ohne nasses Symbol das Radar, sonst die Temperatur', () => {
    const data = makeData();
    data.precipInsight = { kind: 'raining', noun: 'Schneeregen' };
    expect(stepFamilies(data, [step(10, 30, 0.5)])).toEqual(['sleet']);
    const cold = makeData();
    cold.hourly.temperature!.fill(-3);
    expect(stepFamilies(cold, [step(10, 30, 0.5)])).toEqual(['snow']);
  });
});
