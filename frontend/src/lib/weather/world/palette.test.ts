import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, hex, mix, smoothstep, toCss, toTriplet, worldPalette, type PaletteInput, type Rgb } from './palette';

const WHITE: Rgb = [1, 1, 1];
const DRY = { cloud: 0, rain: 0, snow: 0, fog: 0, storm: 0, temperature: 12 };

const WEATHERS: Record<string, Partial<PaletteInput>> = {
  klar: {},
  wolkig: { cloud: 0.6 },
  bedeckt: { cloud: 1 },
  regen: { cloud: 1, rain: 1 },
  schnee: { cloud: 1, snow: 1 },
  nebel: { cloud: 0.9, fog: 1 },
  gewitter: { cloud: 1, rain: 0.8, storm: 1 },
};

/** Every sun elevation from night to noon in every weather */
const scenes = Object.entries(WEATHERS).flatMap(([name, weather]) =>
  Array.from({ length: 42 }, (_, i) => {
    const sunElevation = -20 + i * 2;
    return { name: `${name} bei ${sunElevation}°`, palette: worldPalette({ ...DRY, ...weather, sunElevation }) };
  }),
);

const css = readFileSync(resolve(__dirname, '../../../styles/global.css'), 'utf8');
const page = css.slice(css.indexOf('.wx-page {'), css.indexOf('@layer components', css.indexOf('.wx-page {')));
const gray = (step: number): Rgb => {
  const found = page.match(new RegExp(`--color-gray-${step}: (#[0-9a-f]{6})`));
  if (!found) throw new Error(`gray-${step} fehlt in .wx-page`);
  return hex(found[1]);
};

const worst = (color: (palette: (typeof scenes)[number]['palette']) => Rgb, text: Rgb) =>
  scenes
    .map(({ name, palette }) => ({ name, ratio: contrastRatio(color(palette), text) }))
    .reduce((a, b) => (b.ratio < a.ratio ? b : a));

describe('Kontrast vor dem See', () => {
  it('weißer Text und Zweittext sind auf dem Wasser überall lesbar', () => {
    for (const depth of [0, 1, 2]) {
      expect(worst((p) => p.deep[depth], WHITE).ratio).toBeGreaterThanOrEqual(4.5);
      expect(worst((p) => p.deep[depth], gray(300)).ratio).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('wird nach unten immer dunkler', () => {
    for (const { name, palette } of scenes) {
      const [top, middle, bottom] = palette.deep.map((c) => contrastRatio(c, WHITE));
      expect(middle, name).toBeGreaterThan(top);
      expect(bottom, name).toBeGreaterThan(middle);
    }
  });
});

describe('worldPalette', () => {
  it('springt nirgends, wenn die Sonne steigt', () => {
    for (const weather of Object.values(WEATHERS)) {
      for (let e = -20; e < 60; e += 0.5) {
        const a = worldPalette({ ...DRY, ...weather, sunElevation: e });
        const b = worldPalette({ ...DRY, ...weather, sunElevation: e + 0.5 });
        for (const key of ['skyTop', 'skyMid', 'skyHorizon', 'water'] as const) {
          for (let c = 0; c < 3; c++) expect(Math.abs(a[key][c] - b[key][c])).toBeLessThan(0.09);
        }
      }
    }
  });

  it('färbt die Zahl bei Hitze warm und bei Frost kühl', () => {
    const digit = (temperature: number) => worldPalette({ ...DRY, sunElevation: 30, temperature }).digitTop;
    expect(digit(36)[2]).toBeLessThan(digit(36)[0]);
    expect(digit(-10)[0]).toBeLessThan(digit(-10)[2]);
    expect(digit(12)).toEqual([1, 1, 1]);
  });

  it('bleibt in allen Farben zwischen 0 und 1', () => {
    for (const { palette } of scenes) {
      for (const color of Object.values(palette).flatMap((v) => (typeof v[0] === 'number' ? [v] : v)) as Rgb[]) {
        for (const channel of color) {
          expect(channel).toBeGreaterThanOrEqual(0);
          expect(channel).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});

describe('Helfer', () => {
  it('schreibt Farben für CSS', () => {
    expect(toTriplet(hex('#0c2850'))).toBe('12 40 80');
    expect(toCss([1.2, -0.1, 0.5])).toBe('rgb(255 0 128)');
  });

  it('smoothstep klemmt an den Enden', () => {
    expect([smoothstep(0, 1, -3), smoothstep(0, 1, 0.5), smoothstep(0, 1, 7)]).toEqual([0, 0.5, 1]);
  });
});
