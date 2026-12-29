import { describe, expect, it } from 'vitest';
import { DAY_KEYS, local, makeData, setHours, TZ } from './__tests__/shareTestData';
import { buildDayHours, hourFacts, pickDayHours } from './dayHours';
import type { WeatherData } from './types';
import { getHourInTimezone } from './utils';

/** The same data, but the hours end after `hours` */
function cut(data: WeatherData, hours: number): WeatherData {
  const hourly = Object.fromEntries(
    Object.entries(data.hourly).map(([key, arr]) => [
      key,
      arr && typeof (arr as unknown[]).slice === 'function' ? (arr as unknown[]).slice(0, hours) : arr,
    ]),
  );
  return { ...data, hourly } as unknown as WeatherData;
}

describe('buildDayHours', () => {
  it('nimmt genau die Stunden des Kalendertags', () => {
    const hours = buildDayHours(makeData(), DAY_KEYS[2], local(0, 9, 30));
    expect(hours).toHaveLength(24);
    expect(hours.map((h) => h.hour)).toEqual(Array.from({ length: 24 }, (_, i) => i));
    expect(hours.every((h) => getHourInTimezone(h.time, TZ) === h.hour)).toBe(true);
  });

  it('zeigt heute nur, was noch kommt', () => {
    const hours = buildDayHours(makeData(), DAY_KEYS[0], local(0, 9, 30));
    expect(hours[0].hour).toBe(10);
    expect(hours[hours.length - 1].hour).toBe(23);
  });

  it('lässt Stunden ohne Temperatur weg', () => {
    const data = makeData();
    const at = data.hourly.time.findIndex((t) => t.getTime() === local(1, 5).getTime());
    data.hourly.temperature![at] = NaN;
    const hours = buildDayHours(data, DAY_KEYS[1], local(0, 9));
    expect(hours).toHaveLength(23);
    expect(hours.some((h) => h.hour === 5)).toBe(false);
  });
});

describe('pickDayHours', () => {
  const now = local(0, 9);

  it('bleibt bei den Stunden der Leiste', () => {
    const view = makeData();
    const mixed = makeData();
    expect(pickDayHours(view, mixed, DAY_KEYS[1], now).data).toBe(view);
  });

  it('nimmt den Konsens, wenn die Stunden der Leiste nicht reichen', () => {
    const mixed = makeData();
    const view = cut(mixed, 24 + 10);
    const picked = pickDayHours(view, mixed, DAY_KEYS[1], now);
    expect(picked.data).toBe(mixed);
    expect(picked.hours).toHaveLength(24);
  });

  it('ist leer, wo es keine Stunden mehr gibt', () => {
    const view = cut(makeData(), 24);
    expect(pickDayHours(view, view, DAY_KEYS[3], now).hours).toEqual([]);
  });
});

describe('hourFacts', () => {
  it('nennt die Werte einer Stunde und lässt Fehlendes weg', () => {
    const data = makeData();
    setHours(data, 1, 12, 14, { rain: 1.2, code: 61, temp: 6, cloud: 95 });
    const i = data.hourly.time.findIndex((t) => t.getTime() === local(1, 13).getTime());
    data.hourly.visibility = Float32Array.from(data.hourly.time, () => 4200);
    data.hourly.dewPoint = Float32Array.from(data.hourly.time, () => NaN);
    const facts = new Map(hourFacts(data, i).map((f) => [f.label, f]));
    expect(facts.get('Niederschlag')?.value).toBe('1,2 mm');
    expect(facts.get('Sicht')?.value).toBe('4,2 km');
    expect(facts.get('Luftfeuchte')?.sub).toBeUndefined();
    for (const fact of facts.values()) expect(`${fact.value}${fact.sub ?? ''}`).not.toMatch(/NaN|null|undefined/);
  });
});
