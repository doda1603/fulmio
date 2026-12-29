import { describe, expect, it } from 'vitest';
import { arcPosition, solarElevation, solarHourAngle, sunPhase } from './sun';

const FREIBURG = { lat: 47.999, lon: 7.842 };
const SYDNEY = { lat: -33.87, lon: 151.21 };

describe('solarElevation', () => {
  it('trifft die bekannten Mittagshöhen auf ein Grad', () => {
    // Highest sun position in Freiburg: 90 − latitude ± 23.44
    const summer = solarElevation(new Date('2026-06-21T11:30:00Z'), FREIBURG.lat, FREIBURG.lon);
    const winter = solarElevation(new Date('2026-12-21T11:27:00Z'), FREIBURG.lat, FREIBURG.lon);
    expect(summer).toBeCloseTo(65.4, 0);
    expect(winter).toBeCloseTo(18.6, 0);
  });

  it('steht am 22. Dezember zu Auf- und Untergang in Freiburg am Horizont', () => {
    // 08:15 and 16:38 CET, including refraction the center of the sun is just below
    for (const time of ['2026-12-22T07:15:00Z', '2026-12-22T15:38:00Z']) {
      expect(Math.abs(solarElevation(new Date(time), FREIBURG.lat, FREIBURG.lon) + 0.8)).toBeLessThan(1);
    }
  });

  it('ist um Mitternacht negativ', () => {
    expect(solarElevation(new Date('2026-12-22T23:00:00Z'), FREIBURG.lat, FREIBURG.lon)).toBeLessThan(-50);
  });
});

describe('sunPhase', () => {
  it('läuft von 0 beim Aufgang über 0,5 am Mittag zu 1 beim Untergang', () => {
    const at = (iso: string) => sunPhase(new Date(iso), FREIBURG.lat, FREIBURG.lon);
    expect(at('2026-12-22T07:25:00Z')).toBeCloseTo(0, 1);
    expect(at('2026-12-22T11:27:00Z')).toBeCloseTo(0.5, 1);
    expect(at('2026-12-22T15:34:00Z')).toBeCloseTo(1, 1);
    expect(at('2026-12-22T23:27:00Z')).toBeCloseTo(1.5, 1);
  });

  it('bleibt in Polarnacht und Mitternachtssonne im Bereich 0 bis 2', () => {
    for (const month of ['06', '12']) {
      for (let hour = 0; hour < 24; hour++) {
        const phase = sunPhase(new Date(`2026-${month}-21T${String(hour).padStart(2, '0')}:00:00Z`), 78.2, 15.6);
        expect(phase).toBeGreaterThanOrEqual(0);
        expect(phase).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe('arcPosition', () => {
  it('zieht im Norden von links nach rechts und im Süden andersherum', () => {
    expect(arcPosition(0.1, false).x).toBeLessThan(0.5);
    expect(arcPosition(0.9, false).x).toBeGreaterThan(0.5);
    expect(arcPosition(0.1, true).x).toBeGreaterThan(0.5);
    expect(arcPosition(0.5, true)).toEqual({ x: 0.5, y: 1 });
  });

  it('liegt nachts unter dem Horizont', () => {
    expect(arcPosition(1.5, false).y).toBeLessThan(0);
  });
});

describe('solarHourAngle', () => {
  it('ist mittags null und springt nicht über ±180', () => {
    expect(Math.abs(solarHourAngle(new Date('2026-12-22T01:53:00Z'), SYDNEY.lon))).toBeLessThan(1);
    for (let hour = 0; hour < 48; hour++) {
      const angle = solarHourAngle(new Date(Date.UTC(2026, 11, 22, hour)), SYDNEY.lon);
      expect(angle).toBeGreaterThanOrEqual(-180);
      expect(angle).toBeLessThan(180);
    }
  });
});
