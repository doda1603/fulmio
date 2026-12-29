import { describe, expect, it } from 'vitest';
import { Lightning } from './lightning';

describe('Lightning', () => {
  it('schlägt nur bei Gewitter ein und verlischt wieder', () => {
    const bolt = new Lightning(() => 0.5);
    for (let t = 1; t < 20_000; t += 50) expect(bolt.at(t, false)).toBe(0);

    let peak = 0;
    let lit = 0;
    let dark = 0;
    for (let t = 20_000; t < 60_000; t += 16) {
      const light = bolt.at(t, true);
      expect(light).toBeGreaterThanOrEqual(0);
      expect(light).toBeLessThanOrEqual(1);
      peak = Math.max(peak, light);
      if (light > 0) lit++;
      else dark++;
    }
    expect(peak).toBeGreaterThan(0.8);
    expect(lit).toBeGreaterThan(20);
    expect(dark).toBeGreaterThan(lit * 3);
  });

  it('trifft nur innerhalb der angegebenen Breite', () => {
    let n = 0;
    const bolt = new Lightning(() => (n++ % 2 ? 0.99 : 0.01));
    for (let t = 1; t < 60_000; t += 16) {
      bolt.at(t, true, 0.5);
      expect(Math.abs(bolt.x)).toBeLessThanOrEqual(0.35);
    }
  });
});
