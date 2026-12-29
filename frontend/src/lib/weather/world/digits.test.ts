import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CAP, digitRect, digitText, digitWidth, placeDigits, ridgeScale } from './digits';
import { highestBetween, proceduralTerrain } from './terrain';

// jsdom has no canvas: a font in which every character is 0.6 wide
beforeAll(() => {
  const context = { font: '', measureText: (text: string) => ({ width: text.length * 60 }) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as never);
});

describe('digitText', () => {
  it('nimmt ein echtes Minus und kennt keine minus null', () => {
    expect([digitText(-7.4), digitText(-0.3), digitText(0.4), digitText(21.5)]).toEqual(['−7', '0', '0', '22']);
  });
});

describe('placeDigits', () => {
  const alps = proceduralTerrain(5, 1, 600);
  const plain = proceduralTerrain(5, 0, 20);
  const phone = { width: 390 / 330, limit: 0.74, ridgeHalf: 0.9 };
  const wide = { width: 1280 / 420, limit: 0.85, ridgeHalf: 1.52 };

  it('passt in die Breite und unter den Kopf der Seite', () => {
    for (const terrain of [alps, plain]) {
      for (const room of [phone, wide]) {
        for (const text of ['4', '21', '−12']) {
          const widest = digitWidth(text);
          const place = placeDigits(widest, terrain, room);
          expect(place.size * widest).toBeLessThanOrEqual(room.width * 0.86 + 1e-9);
          expect(place.base + place.size * CAP).toBeLessThanOrEqual(room.limit + 1e-9);
          expect(place.base).toBeGreaterThanOrEqual(0.05);
        }
      }
    }
  });

  it('verdeckt nur den Fuß der Zahl', () => {
    const widest = digitWidth('21');
    const place = placeDigits(widest, alps, wide);
    const half = (place.size * widest) / 2 / wide.ridgeHalf / 2;
    const covered = highestBetween(alps, 0.5 - half, 0.5 + half) - place.base;
    expect(covered / (place.size * CAP)).toBeLessThan(0.35);
  });

  it('staucht die Berge erst, wenn über der Zahl kaum Himmel bleibt', () => {
    expect(ridgeScale(0.8)).toBe(1);
    expect(ridgeScale(0.4)).toBeLessThan(0.8);
    expect(ridgeScale(0.05)).toBe(0.45);
    const tight = { ...wide, limit: 0.4 };
    const flat = placeDigits(1, alps, { ...tight, ridgeScale: ridgeScale(0.4) });
    expect(flat.size).toBeGreaterThanOrEqual(placeDigits(1, alps, tight).size);
  });

  it('das Rechteck umschließt die Zahl', () => {
    const rect = digitRect('4', { size: 0.5, base: 0.2 });
    expect(rect.x1 - rect.x0).toBeGreaterThan(digitWidth('4') * 0.5);
    expect(rect.y0).toBeLessThan(0.2);
    expect(rect.y1).toBeGreaterThan(0.2 + CAP * 0.5);
  });
});
