import { describe, expect, it } from 'vitest';
import { local, makeData } from './__tests__/shareTestData';
import { nowDetails } from './todayDetails';
import type { WeatherData } from './types';

const indexOf = (data: WeatherData, time: Date) => data.hourly.time.findIndex((t) => t.getTime() === time.getTime());

function setup(change: (data: WeatherData, i: number) => void = () => {}) {
  const data = makeData();
  const i = indexOf(data, local(0, 12));
  change(data, i);
  return new Map(nowDetails(data, i, 0).map((d) => [d.label, d]));
}

describe('nowDetails', () => {
  it('ordnet die Sicht ein', () => {
    const at = (meters: number) =>
      setup((d) => (d.hourly.visibility = Float32Array.from(d.hourly.time, () => meters))).get('Sicht');
    expect(at(300)).toEqual({ label: 'Sicht', value: '300 m', sub: 'Nebel' });
    expect(at(2500)?.sub).toBe('dunstig');
    expect(at(12_000)?.value).toBe('12 km');
    expect(at(24_140)?.sub).toBe('sehr klare Luft');
  });

  it('zeigt die Sonne nur mit dem Sonnen-Mix und nennt den gemessenen Teil', () => {
    expect(setup().has('Sonne heute')).toBe(false);
    const planned = setup((d) => (d.sunshine = {} as WeatherData['sunshine']));
    expect(planned.get('Sonne heute')?.sub).toBeUndefined();
    expect(planned.has('Sonne heute')).toBe(true);
    const measured = setup((d) => (d.sunshine = { observedTodaySeconds: 5400 } as WeatherData['sunshine']));
    expect(measured.get('Sonne heute')?.sub).toBe('bisher 1,5 gemessen');
  });

  it('zeigt das Gewitterrisiko nur, wenn es eins gibt', () => {
    expect(setup().has('Gewitterrisiko')).toBe(false);
    const stormy = setup((d, i) => {
      d.hourly.cape = Float32Array.from(d.hourly.time, () => 1500);
      d.hourly.thunderstormProbability![i] = 45;
    });
    expect(stormy.get('Gewitterrisiko')?.value).toBe('Mittel');
  });

  it('lässt weg, was die Daten nicht hergeben', () => {
    const data = makeData();
    data.hourly.visibility = null as never;
    for (const d of nowDetails(data, -1, -1)) expect(`${d.value}${d.sub ?? ''}`).not.toMatch(/NaN|undefined/);
    expect(nowDetails(data, -1, -1).some((d) => d.label === 'Sicht' || d.label === 'Sonne heute')).toBe(false);
  });
});
