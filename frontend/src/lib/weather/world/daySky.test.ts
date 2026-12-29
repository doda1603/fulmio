import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { daySky, miniRidge, weatherOfIcon } from './daySky';
import { contrastRatio, luminance } from './palette';

const icons = readdirSync(resolve(__dirname, '../../../../public/weathericons')).filter((f) => f.endsWith('.svg'));

describe('daySky', () => {
  it('trägt bei jedem Wettersymbol und jeder Temperatur weißen Text', () => {
    expect(icons.length).toBeGreaterThan(10);
    for (const icon of icons) {
      for (const temperature of [-15, 5, 35, null]) {
        const sky = daySky(`/weathericons/${icon}`, temperature);
        expect(contrastRatio(sky.from, [1, 1, 1]), icon).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(sky.to, [1, 1, 1]), icon).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('macht Sonnentage bunter als Regentage', () => {
    const colorful = (icon: string) => {
      const { to } = daySky(icon, 15);
      return Math.max(...to) - Math.min(...to);
    };
    expect(colorful('/weathericons/sunny.svg')).toBeGreaterThan(colorful('/weathericons/rain.svg'));
    expect(luminance(daySky('/weathericons/thunder.svg', 15).to)).toBeLessThan(0.18);
  });
});

describe('weatherOfIcon', () => {
  it('folgt dem Namen des Symbols', () => {
    expect(weatherOfIcon('/weathericons/thunder.svg')).toMatchObject({ storm: 1 });
    expect(weatherOfIcon('/weathericons/nebel.svg')).toMatchObject({ fog: 1, rain: 0 });
    expect(weatherOfIcon('/weathericons/snow.svg').snow).toBeGreaterThan(0);
    expect(weatherOfIcon('/weathericons/rain.svg').rain).toBeGreaterThan(weatherOfIcon('/weathericons/drizzle.svg').rain);
    expect(weatherOfIcon('')).toEqual({ cloud: 0, rain: 0, snow: 0, fog: 0, storm: 0 });
  });
});

describe('miniRidge', () => {
  it('ist je Tag fest und bleibt im Feld', () => {
    expect(miniRidge(4, 20)).toBe(miniRidge(4, 20));
    expect(miniRidge(4, 20)).not.toBe(miniRidge(5, 20));
    const ys = [...miniRidge(4, 30).matchAll(/[ML][\d.]+ ([\d.-]+)/g)].map((m) => Number(m[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(40);
  });
});
