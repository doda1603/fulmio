import { describe, it, expect } from 'vitest';
import { konradCellHazards } from './hazards';
import type { ThunderstormCell } from './types';

function makeCell(overrides: Partial<ThunderstormCell> = {}): ThunderstormCell {
  return {
    id: '21',
    lat: 48.0,
    lon: 10.0,
    speedKmh: 40,
    detections: 3,
    hail: false,
    gust: false,
    heavyRain: false,
    heavyRainMm: 0,
    severityPoints: 0,
    maxGustKmh: 0,
    lightningRate: 0,
    mesocyclone: false,
    distanceKm: 30,
    overhead: false,
    approaching: false,
    closestApproachKm: 30,
    ...overrides,
  };
}

describe('konradCellHazards', () => {
  it('returns nothing without cells', () => {
    expect(konradCellHazards([])).toEqual([]);
    expect(konradCellHazards(undefined)).toEqual([]);
  });

  it('warns about an overhead cell with flag details', () => {
    const cell = makeCell({
      overhead: true,
      distanceKm: 1.2,
      hail: true,
      heavyRain: true,
      heavyRainMm: 17,
      gust: true,
      maxGustKmh: 95,
      lightningRate: 12,
      mesocyclone: true,
    });
    const hazards = konradCellHazards([cell], 42);
    expect(hazards).toHaveLength(1);
    const h = hazards[0];
    expect(h.level).toBe('warning');
    expect(h.title).toBe('Gewitterzelle über dir');
    expect(h.source).toBe('DWD Radar');
    expect(h.id).toBe('konrad-cell-21-42');
    expect(h.description).toContain('Hagelgefahr');
    expect(h.description).toContain('17 mm/h');
    expect(h.description).toContain('95 km/h');
    expect(h.description).toContain('Blitzentladung');
    expect(h.description).toContain('Mesozyklon');
  });

  it('reports an approaching cell as watch', () => {
    const cell = makeCell({ approaching: true, etaMinutes: 25, closestApproachKm: 8, distanceKm: 20 });
    const hazards = konradCellHazards([cell], 1);
    expect(hazards).toHaveLength(1);
    expect(hazards[0].level).toBe('watch');
    expect(hazards[0].title).toBe('Gewitterzelle in ~25 Minuten');
    expect(hazards[0].description).toContain('20 km');
  });

  it('escalates an approaching hail cell to warning', () => {
    const cell = makeCell({ approaching: true, etaMinutes: 15, closestApproachKm: 5, hail: true });
    const hazards = konradCellHazards([cell], 1);
    expect(hazards[0].level).toBe('warning');
  });

  it('ignores cells that are too far out or miss the point', () => {
    expect(
      konradCellHazards([makeCell({ approaching: true, etaMinutes: 60, closestApproachKm: 8 })]),
    ).toEqual([]);
    expect(
      konradCellHazards([makeCell({ approaching: true, etaMinutes: 20, closestApproachKm: 22 })]),
    ).toEqual([]);
    expect(konradCellHazards([makeCell({ distanceKm: 40 })])).toEqual([]);
  });

  it('prefers the overhead cell and returns at most one hazard', () => {
    const hazards = konradCellHazards([
      makeCell({ id: 'a', approaching: true, etaMinutes: 10, closestApproachKm: 3 }),
      makeCell({ id: 'b', overhead: true, distanceKm: 0.5 }),
    ]);
    expect(hazards).toHaveLength(1);
    expect(hazards[0].id).toContain('konrad-cell-b-');
  });
});
