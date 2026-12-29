import { describe, expect, it } from 'vitest';
import { contrastRatio, type Rgb } from './palette';
import { placeScene, ridgePaths, scatter, type PlaceWeather } from './placeScene';
import { proceduralTerrain } from './terrain';

const FREIBURG = { latitude: 48, longitude: 7.84 };
const WHITE: Rgb = [1, 1, 1];
const DRY: PlaceWeather = { temperature: 8, cloudCover: 10, precipitation: 0, snowfall: 0, weatherCode: 1 };
const at = (hour: number) => new Date(Date.UTC(2026, 5, 21, hour));

describe('placeScene', () => {
  it('trägt zu jeder Stunde und bei jedem Wetter weißen Text', () => {
    const weathers: PlaceWeather[] = [
      DRY,
      { ...DRY, cloudCover: 100 },
      { ...DRY, precipitation: 3, cloudCover: 90 },
      { ...DRY, precipitation: 1, snowfall: 1, cloudCover: 100 },
      { ...DRY, weatherCode: 45, cloudCover: 100 },
      { ...DRY, weatherCode: 95, precipitation: 6, cloudCover: 100 },
    ];
    for (const weather of weathers) {
      for (let hour = 0; hour < 24; hour++) {
        const scene = placeScene(weather, FREIBURG, at(hour));
        expect(contrastRatio(scene.sky[0], WHITE)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(scene.sky[1], WHITE)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(scene.ground, WHITE)).toBeGreaterThanOrEqual(7);
        // Only the big number stands in front of the mountains
        for (const ridge of scene.ridges) expect(contrastRatio(ridge, WHITE)).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('zeigt mittags die Sonne, nachts Sterne und bei Schnee Flocken statt Tropfen', () => {
    expect(placeScene(DRY, FREIBURG, at(12)).orb).toMatchObject({ isSun: true });
    const night = placeScene(DRY, FREIBURG, at(23));
    expect(night.orb.isSun).toBe(false);
    expect(night.stars).toBeGreaterThan(0.5);
    const snow = placeScene({ ...DRY, precipitation: 1, snowfall: 1 }, FREIBURG, at(12));
    expect(snow.snow).toBeGreaterThan(0);
    expect(snow.rain).toBe(0);
  });
});

describe('ridgePaths', () => {
  it('füllt die ganze Breite und bleibt über dem Boden', () => {
    const paths = ridgePaths(proceduralTerrain(3, 1, 500), 360, 94, 126);
    expect(paths).toHaveLength(4);
    for (const path of paths) {
      expect(path).toMatch(/^M0 95L0\.0 .*L360 95Z$/);
      const ys = [...path.matchAll(/ ([\d.-]+)/g)].map((m) => Number(m[1]));
      expect(Math.min(...ys)).toBeGreaterThan(30);
    }
  });
});

describe('scatter', () => {
  it('ist je Ort fest', () => {
    expect(scatter(5, 10, 360, 60)).toEqual(scatter(5, 10, 360, 60));
    expect(scatter(5, 10, 360, 60)).not.toEqual(scatter(6, 10, 360, 60));
  });
});
