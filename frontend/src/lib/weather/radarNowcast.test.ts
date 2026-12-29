import { describe, expect, it } from 'vitest';
import { driftedCloudCorners, radarHint, steeringQuery, type CloudMapPayload, type NowcastMapPrecip } from './radarNowcast';

const base: CloudMapPayload = {
  available: true,
  time: '2026-10-26T12:00:00Z',
  coordinates: [
    [8, 52],
    [11, 52],
    [11, 50],
    [8, 50],
  ],
  motion: { lonPerHour: 1, latPerHour: -0.5 },
};

describe('driftedCloudCorners', () => {
  it('shifts the image by the drift since the satellite time', () => {
    const at = new Date('2026-10-26T13:30:00Z').getTime();
    expect(driftedCloudCorners(base, at)).toEqual([
      [9.5, 51.25],
      [12.5, 51.25],
      [12.5, 49.25],
      [9.5, 49.25],
    ]);
  });

  it('never shifts back before the image and stays put without drift', () => {
    const before = new Date('2026-10-26T11:00:00Z').getTime();
    expect(driftedCloudCorners(base, before)).toEqual(base.coordinates);
    expect(driftedCloudCorners({ ...base, motion: undefined }, Date.now())).toEqual(base.coordinates);
  });
});

describe('steeringQuery', () => {
  it('rundet auf 10° und 5 km/h', () => {
    expect(steeringQuery({ headingDeg: 133, speedKmh: 27 })).toBe('&heading=130&kmh=25');
    expect(steeringQuery({ headingDeg: 357, speedKmh: 55.2 })).toBe('&heading=0&kmh=55');
  });

  it('ist leer ohne brauchbaren Wind', () => {
    expect(steeringQuery(null)).toBe('');
    expect(steeringQuery({ headingDeg: 90, speedKmh: 2 })).toBe('');
    expect(steeringQuery({ headingDeg: NaN, speedKmh: 30 })).toBe('');
  });
});

describe('radarHint', () => {
  const hint = (precip?: NowcastMapPrecip) => radarHint({ available: true, km: 160, precip });

  it('sagt, wenn auf der ganzen Karte nichts fällt', () => {
    expect(hint({ peakKm2: 0 })).toBe('Kein Niederschlag im Umkreis von 80 km in den nächsten 2 Stunden');
  });

  it('nennt einzelne Flecken so und wie weit der nächste weg ist', () => {
    expect(hint({ nearestKm: 67, peakKm2: 3 })).toBe('Nur vereinzelt Niederschlag, der nächste rund 65 km entfernt');
    expect(hint({ nearestKm: 3, peakKm2: 26 })).toBe('Nur vereinzelt Niederschlag');
  });

  it('nennt die Entfernung, wenn es erst außerhalb des sichtbaren Teils regnet', () => {
    expect(hint({ nearestKm: 47, peakKm2: 900 })).toBe('Nächster Niederschlag rund 45 km entfernt');
  });

  it('schweigt, wenn genug zu sehen ist oder das Radar zu wenig abdeckt', () => {
    expect(hint({ nearestKm: 12, peakKm2: 900 })).toBeNull();
    expect(hint()).toBeNull();
  });
});
