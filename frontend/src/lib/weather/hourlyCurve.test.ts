import { describe, it, expect } from 'vitest';
import { buildHourlyCurve, CURVE_COLUMN, CURVE_HEIGHT } from './hourlyCurve';

const hours = (temps: number[], rain: number[] = []) =>
  temps.map((temperature, i) => ({ temperature, precipitation: rain[i] ?? 0 }));

describe('buildHourlyCurve', () => {
  it('braucht mindestens zwei Stunden', () => {
    expect(buildHourlyCurve([])).toBeNull();
    expect(buildHourlyCurve(hours([5]))).toBeNull();
  });

  it('legt jede Stunde auf die Mitte ihrer Spalte', () => {
    const curve = buildHourlyCurve(hours([5, 6, 7]))!;
    expect(curve.width).toBe(3 * CURVE_COLUMN);
    expect(curve.xs).toEqual([32, 96, 160]);
  });

  it('rechnet auch mit schmaleren Spalten', () => {
    const wide = buildHourlyCurve(hours([5, 6, 7], [0, 2, 0]))!;
    const narrow = buildHourlyCurve(hours([5, 6, 7], [0, 2, 0]), CURVE_COLUMN / 2)!;
    expect(narrow.width).toBe(wide.width / 2);
    expect(narrow.xs).toEqual(wide.xs.map((x) => x / 2));
    expect(narrow.ys).toEqual(wide.ys);
  });

  it('zeichnet wärmere Stunden höher', () => {
    const curve = buildHourlyCurve(hours([2, 12, 7]))!;
    expect(curve.ys[1]).toBeLessThan(curve.ys[2]);
    expect(curve.ys[2]).toBeLessThan(curve.ys[0]);
    // Warmest and coldest hour use the full height: space remains at the top for the
    // degree number, at the bottom for the rain bars
    expect(curve.ys[1]).toBe(30);
    expect(curve.ys[0]).toBe(66);
  });

  it('lässt einen fast gleich warmen Tag flach', () => {
    const flat = buildHourlyCurve(hours([5, 5.4, 5.2, 5]))!;
    const spread = Math.max(...flat.ys) - Math.min(...flat.ys);
    expect(spread).toBeLessThan(5);
    // and centered, not stuck to the top edge
    expect(flat.ys[0]).toBeGreaterThan(40);
    expect(flat.ys[0]).toBeLessThan(56);
  });

  it('führt Kurve und Fläche von Rand zu Rand', () => {
    const curve = buildHourlyCurve(hours([1, 3]))!;
    expect(curve.line.startsWith(`M0,${curve.ys[0]}`)).toBe(true);
    expect(curve.line.endsWith(`${curve.width},${curve.ys[1]}`)).toBe(true);
    expect(curve.area.endsWith(`L${curve.width} ${CURVE_HEIGHT}L0 ${CURVE_HEIGHT}Z`)).toBe(true);
  });

  it('zeichnet Regenbalken erst ab 0,1 mm und deckelt sie', () => {
    expect(buildHourlyCurve(hours([5, 5], [0, 0.05]))!.bars).toBe('');

    const curve = buildHourlyCurve(hours([5, 5, 5], [0.1, 0, 9]))!;
    const bars = curve.bars.split('Z').filter(Boolean);
    expect(bars).toHaveLength(2);
    // light rain stays visible, heavy rain does not reach into the curve
    const top = (bar: string) => Number(/V([\d.]+)/.exec(bar)![1]) - 3;
    expect(CURVE_HEIGHT - top(bars[0])).toBe(3);
    expect(CURVE_HEIGHT - top(bars[1])).toBe(14);
    expect(top(bars[1])).toBeGreaterThan(Math.max(...curve.ys));
  });

  it('färbt die Kurve nach Temperatur wie die Balken der Tagesliste', () => {
    const curve = buildHourlyCurve(hours([-3, 8, 22]))!;
    expect(curve.stops.map((s) => s.color)).toEqual(['#93c5fd', '#6ee7b7', '#fbbf24']);
    expect(curve.stops[0].offset).toBeCloseTo(16.7, 1);
    expect(curve.stops[2].offset).toBeCloseTo(83.3, 1);
  });
});
