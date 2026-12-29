import { describe, expect, it } from 'vitest';
import {
  highestBetween,
  MAX_RIDGE,
  panorama,
  panoramaScore,
  placeSeed,
  proceduralTerrain,
  RIDGE_COLUMNS,
  RIDGE_LAYERS,
  seededRandom,
  snowLineHeights,
  terrainFromPanorama,
  withoutNeedles,
  type ElevationSampler,
} from './terrain';

/** Cone-shaped mountain: summit height, distance to the south and half width in m, otherwise land 200 m high */
const cone =
  (peak: number, south: number, radius: number): ElevationSampler =>
  (east, north) =>
    200 + Math.max(0, peak - 200) * Math.max(0, 1 - Math.hypot(east, north + south) / radius);

describe('proceduralTerrain', () => {
  it('ist je Ort immer dieselbe Landschaft', () => {
    const a = proceduralTerrain(placeSeed(48, 7.84), 0.6, 280);
    const b = proceduralTerrain(placeSeed(48.01, 7.83), 0.6, 280);
    expect(a.heights).toEqual(b.heights);
    expect(placeSeed(48, 7.84)).not.toBe(placeSeed(60.4, 5.3));
  });

  it('bleibt im Bild und wird mit dem Relief höher', () => {
    const top = (relief: number) => Math.max(...proceduralTerrain(7, relief, 100).heights);
    for (const relief of [0, 0.5, 1]) {
      const { heights } = proceduralTerrain(42, relief, 100);
      expect(heights).toHaveLength(RIDGE_LAYERS * RIDGE_COLUMNS);
      expect(Math.min(...heights)).toBeGreaterThan(0);
      expect(Math.max(...heights)).toBeLessThanOrEqual(MAX_RIDGE + 1e-6);
    }
    expect(top(1)).toBeGreaterThan(top(0) * 1.5);
  });

  it('liefert Zufall zwischen 0 und 1', () => {
    const random = seededRandom(1);
    const values = Array.from({ length: 500 }, random);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
    expect(new Set(values).size).toBeGreaterThan(490);
  });
});

describe('panorama', () => {
  it('sieht einen Berg im Süden in der Mitte des Bildes, in der richtigen Ebene', () => {
    const view = panorama(cone(2400, 20_000, 5_000), 180);
    const layer = view.angles.subarray(RIDGE_COLUMNS, 2 * RIDGE_COLUMNS); // 14 to 32 km
    const peak = layer.indexOf(Math.max(...layer));
    expect(Math.abs(peak / RIDGE_COLUMNS - 0.5)).toBeLessThan(0.03);
    expect(Math.max(...layer)).toBeGreaterThan(5);
    expect(Math.max(...view.angles.subarray(0, RIDGE_COLUMNS))).toBeLessThan(1);
  });

  it('findet nach Norden nichts, die Richtung mit Berg gewinnt', () => {
    const sample = cone(2400, 20_000, 5_000);
    expect(panoramaScore(panorama(sample, 180, 64))).toBeGreaterThan(panoramaScore(panorama(sample, 0, 64)));
  });
});

describe('withoutNeedles', () => {
  it('kappt eine einzelne Nadel und lässt einen breiten Berg stehen', () => {
    const flat = panorama(() => 5, 0);
    const spiked = { ...flat, angles: Float32Array.from(flat.angles) };
    const mountain = 3 * RIDGE_COLUMNS + 300;
    spiked.angles[RIDGE_COLUMNS * 3 + 100] = 12;
    for (let d = -40; d <= 40; d++) spiked.angles[mountain + d] = 6;

    const { angles } = withoutNeedles(spiked);
    expect(angles[RIDGE_COLUMNS * 3 + 100]).toBeLessThan(0.5);
    expect(angles[mountain]).toBe(6);
  });

  it('nimmt einem echten Gipfel nichts Nennenswertes', () => {
    const view = panorama(cone(2400, 20_000, 5_000), 180);
    const before = Math.max(...view.angles);
    expect(Math.max(...withoutNeedles(view).angles)).toBeGreaterThan(before * 0.9);
  });
});

describe('terrainFromPanorama', () => {
  const fallback = proceduralTerrain(3, 0.2, 200);

  it('gibt für flaches Land null zurück', () => {
    expect(terrainFromPanorama(panorama(() => 40, 180), fallback)).toBeNull();
  });

  it('macht aus Hochgebirge Fels und hält die Höhe im Bild', () => {
    const terrain = terrainFromPanorama(panorama(cone(3200, 12_000, 7_000), 180), fallback);
    expect(terrain?.real).toBe(true);
    expect(terrain?.rock).toBeGreaterThan(0.8);
    expect(Math.max(...(terrain?.heights ?? []))).toBeLessThanOrEqual(MAX_RIDGE + 1e-6);
  });

  it('lässt ein Mittelgebirge bewaldet', () => {
    const terrain = terrainFromPanorama(panorama(cone(1200, 12_000, 7_000), 180), fallback);
    expect(terrain?.rock).toBe(0);
  });
});

describe('snowLineHeights und highestBetween', () => {
  const terrain = proceduralTerrain(9, 1, 500);

  it('legt die Schneegrenze am Ort auf die Wasserlinie und ohne Angabe aus dem Bild', () => {
    expect(snowLineHeights(terrain, 500)).toEqual([0, 0, 0, 0]);
    expect(Math.min(...snowLineHeights(terrain, 1500))).toBeGreaterThan(0);
    expect(Math.min(...snowLineHeights(terrain, null))).toBeGreaterThan(1);
  });

  it('findet den höchsten Punkt nur im gefragten Abschnitt', () => {
    const all = highestBetween(terrain, 0, 1);
    expect(all).toBeCloseTo(Math.max(...terrain.heights), 6);
    expect(highestBetween(terrain, 0.4, 0.45)).toBeLessThanOrEqual(all);
    expect(highestBetween(terrain, -1, 2)).toBe(all);
  });
});
