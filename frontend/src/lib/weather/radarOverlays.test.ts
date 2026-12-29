import { describe, expect, it } from 'vitest';
import type { OfficialWeatherWarning } from './officialWarnings';
import type { ThunderstormCell } from './types';
import { cellSummary, cellsToGeoJSON, destinationPoint, warningColor, warningsToGeoJSON } from './radarOverlays';

function warning(over: Partial<OfficialWeatherWarning>): OfficialWeatherWarning {
  return {
    id: 'w',
    headline: 'Amtliche WARNUNG vor FROST',
    description: '',
    event: 'FROST',
    severity: 'Moderate',
    urgency: 'Immediate',
    onset: '',
    expires: '',
    source: 'DWD',
    official: true,
    ...over,
  } as OfficialWeatherWarning;
}

function cell(over: Partial<ThunderstormCell>): ThunderstormCell {
  return {
    id: '1',
    lat: 50,
    lon: 10,
    speedKmh: 0,
    detections: 1,
    hail: false,
    gust: false,
    heavyRain: false,
    heavyRainMm: 0,
    severityPoints: 0,
    maxGustKmh: 0,
    lightningRate: 0,
    mesocyclone: false,
    distanceKm: 0,
    overhead: false,
    approaching: false,
    closestApproachKm: 0,
    ...over,
  };
}

describe('warningsToGeoJSON', () => {
  it('closes rings and carries colour, rank and title', () => {
    const fc = warningsToGeoJSON([
      warning({
        severity: 'Severe',
        polygons: [
          [
            [10, 50],
            [11, 50],
            [11, 51],
          ],
        ],
      }),
    ]);
    expect(fc.features).toHaveLength(1);
    const feature = fc.features[0];
    if (feature.geometry.type !== 'Polygon') throw new Error('expected a polygon');
    const ring = feature.geometry.coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(feature.properties).toMatchObject({ rank: 3, color: warningColor('Severe') });
    expect(feature.properties.title).toContain('FROST');
  });

  it('skips warnings without usable polygons', () => {
    const fc = warningsToGeoJSON([warning({}), warning({ polygons: [[[10, 50]]] })]);
    expect(fc.features).toHaveLength(0);
  });
});

describe('destinationPoint', () => {
  it('moves north along the meridian', () => {
    const [lon, lat] = destinationPoint(50, 10, 0, 111.19);
    expect(lon).toBeCloseTo(10, 5);
    expect(lat).toBeCloseTo(51, 1);
  });

  it('moves east at the same latitude', () => {
    const [lon, lat] = destinationPoint(0, 10, 90, 111.19);
    expect(lon).toBeCloseTo(11, 1);
    expect(lat).toBeCloseTo(0, 5);
  });
});

describe('cellsToGeoJSON', () => {
  it('adds a track only with a known heading', () => {
    const fc = cellsToGeoJSON([cell({ speedKmh: 40, headingDeg: 45 }), cell({ id: '2', speedKmh: 40 })]);
    const types = fc.features.map((f) => f.geometry.type);
    expect(types.filter((t) => t === 'LineString')).toHaveLength(1);
    expect(types.filter((t) => t === 'Point')).toHaveLength(2);
  });

  it('marks hail and rotation as severe', () => {
    const fc = cellsToGeoJSON([cell({ hail: true }), cell({ id: '2' })]);
    expect(fc.features.map((f) => f.properties.severe)).toEqual([true, false]);
  });
});

describe('cellSummary', () => {
  it('names the dangers and the speed', () => {
    expect(cellSummary(cell({ hail: true, gust: true, maxGustKmh: 92, speedKmh: 38.4 }))).toBe(
      'Gewitterzelle · Hagel · Böen 92 km/h · zieht mit 38 km/h',
    );
  });
});
