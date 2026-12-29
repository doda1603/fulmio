import { beforeEach, describe, expect, it } from 'vitest';
import { decodeHeights, encodeHeights, nearbyTerrain, storedTerrain } from './elevationTiles';
import { proceduralTerrain, RIDGE_COLUMNS, RIDGE_LAYERS } from './terrain';

const KEY = 'wx-world-terrain-v2';

describe('Höhenprofil auf dem Gerät', () => {
  beforeEach(() => localStorage.clear());

  it('übersteht Speichern und Lesen auf ein Tausendstel genau', () => {
    const { heights } = proceduralTerrain(11, 0.8, 300);
    const back = decodeHeights(encodeHeights(heights));
    expect(back).toHaveLength(RIDGE_LAYERS * RIDGE_COLUMNS);
    heights.forEach((h, i) => expect(Math.abs((back?.[i] ?? 9) - h)).toBeLessThan(0.0011));
  });

  it('verwirft Kaputtes und Profile in anderer Größe', () => {
    expect(decodeHeights('kein base64!')).toBeNull();
    expect(decodeHeights(btoa('zu kurz'))).toBeNull();
  });

  it('unterscheidet unbekannt, flach und gespeichert', () => {
    const { heights } = proceduralTerrain(11, 0.8, 300);
    localStorage.setItem(
      KEY,
      JSON.stringify({
        '53.55,9.99': { h: '', base: [], mpu: [] },
        '48.00,7.84': { h: encodeHeights(heights), base: [1, 1, 1, 1], mpu: [2, 2, 2, 2], rock: 0.4 },
        '1.00,1.00': { h: encodeHeights(heights), base: [1], mpu: [2] },
      }),
    );
    expect(storedTerrain(60, 5)).toBeUndefined();
    expect(storedTerrain(53.551, 9.993)).toBeNull();
    expect(storedTerrain(47.999, 7.842)).toMatchObject({ rock: 0.4, real: true });
    expect(storedTerrain(1, 1)).toBeUndefined();
  });

  it('findet für einen Favoriten das nächste Profil, aber kein fernes', () => {
    const { heights } = proceduralTerrain(11, 0.8, 300);
    const entry = (rock: number) => ({ h: encodeHeights(heights), base: [1, 1, 1, 1], mpu: [2, 2, 2, 2], rock });
    localStorage.setItem(KEY, JSON.stringify({ '48.10,7.90': entry(0.1), '48.00,7.86': entry(0.2) }));
    expect(storedTerrain(47.996, 7.852)).toBeUndefined();
    expect(nearbyTerrain(47.996, 7.852)?.rock).toBe(0.2);
    expect(nearbyTerrain(47.5, 7.85)).toBeUndefined();
  });

  it('kommt mit einem unlesbaren Speicher zurecht', () => {
    localStorage.setItem(KEY, '{kaputt');
    expect(storedTerrain(48, 7.84)).toBeUndefined();
  });
});
