import { describe, expect, it } from 'vitest';
import { local, makeData, setHours } from '../__tests__/shareTestData';
import { buildHourlyOnly } from '../hourlyMiniTimeline';
import { STORM_GUST_KMH } from '../icons';
import {
  buildWorldMoments,
  celestialAt,
  idleMoment,
  mixMoments,
  momentAt,
  momentDistance,
  moonAge,
  precipIntensity,
  reliefAt,
  seasonalSnowLine,
  treesAt,
} from './state';

const FREIBURG = { latitude: 48, longitude: 7.84 };
const NOON = new Date('2026-12-22T11:30:00Z');

describe('Himmelskörper', () => {
  it('kennt Voll- und Neumond', () => {
    // Vollmond am 24. Dezember 2026, 01:28 UTC; Neumond am 9. Dezember, 00:52 UTC
    expect(moonAge(new Date('2026-12-24T01:28:00Z'))).toBeCloseTo(0.5, 1);
    const young = moonAge(new Date('2026-12-09T00:52:00Z'));
    expect(Math.min(young, 1 - young)).toBeLessThan(0.05);
  });

  it('hat mittags die Sonne oben und bei Vollmond nachts den Mond', () => {
    const noon = celestialAt(NOON, FREIBURG);
    expect(noon.sunY).toBeGreaterThan(0.95);
    expect(noon.sunElevation).toBeGreaterThan(15);
    const night = celestialAt(new Date('2026-12-23T23:30:00Z'), FREIBURG);
    expect(night.sunY).toBeLessThan(0);
    expect(night.moonY).toBeGreaterThan(0.8);
  });
});

describe('Landschaft nach Ort und Jahreszeit', () => {
  it('senkt die Schneegrenze im Winter, auf der Südhalbkugel im Juli', () => {
    const july = new Date('2026-07-15T12:00:00Z');
    expect(seasonalSnowLine(47, NOON)).toBeLessThan(seasonalSnowLine(47, july) - 800);
    expect(seasonalSnowLine(-44, july)).toBeLessThan(seasonalSnowLine(-44, NOON));
    expect(seasonalSnowLine(1, NOON)).toBeGreaterThan(5000);
  });

  it('setzt Palmen, Laub- und Nadelbäume nach der Breite', () => {
    expect([treesAt(10), treesAt(-34), treesAt(60)]).toEqual([2, 1, 0]);
  });

  it('macht Berge bergig und die Küste flach', () => {
    expect(reliefAt(46.02, 7.75, 1608)).toBeGreaterThan(0.9);
    expect(reliefAt(53.87, 8.7, 2)).toBeLessThan(0.2);
    expect(reliefAt(52.27, 8.05, 63)).toBeLessThan(0.4);
  });
});

describe('precipIntensity', () => {
  it('zeigt Niesel und lässt trockene Stunden trocken', () => {
    expect(precipIntensity(0.02)).toBe(0);
    expect(precipIntensity(0.1)).toBeGreaterThan(0.25);
    expect(precipIntensity(1)).toBeLessThan(precipIntensity(3));
    expect(precipIntensity(40)).toBe(1);
  });
});

describe('buildWorldMoments', () => {
  const now = local(0, 10, 20);

  it('folgt dem Symbol jeder Stunde und liefert nur endliche Zahlen', () => {
    const data = makeData();
    setHours(data, 0, 13, 15, { rain: 2, code: 63 });
    const points = buildHourlyOnly(data, 24, now);
    const moments = buildWorldMoments(data, points, now);
    expect(moments).toHaveLength(points.length);
    moments.forEach((moment, i) => {
      for (const value of Object.values(moment)) expect(Number.isFinite(value)).toBe(true);
      const wet = /rain|drizzle/.test(points[i].icon);
      expect(moment.rain > 0, points[i].icon).toBe(wet);
    });
    expect(moments.some((m) => m.rain > 0.5)).toBe(true);
    expect(moments.every((m) => m.snow === 0)).toBe(true);
  });

  it('meldet Sturm ab derselben Böe wie die Symbole', () => {
    const data = makeData();
    data.hourly.windGusts!.fill(STORM_GUST_KMH - 1);
    const storm = data.hourly.time.findIndex((t) => t.getTime() === local(0, 15).getTime());
    data.hourly.windGusts![storm] = STORM_GUST_KMH;
    const points = buildHourlyOnly(data, 24, now);
    const moments = buildWorldMoments(data, points, now);
    expect(points.filter((_, i) => moments[i].gale === 1).map((p) => p.index)).toEqual([storm]);
  });

  it('legt nach Schneefall eine Schneedecke, die bleibt', () => {
    const data = makeData();
    data.hourly.temperature?.fill(-3);
    setHours(data, 0, 12, 16, { snow: 1, code: 73 });
    const moments = buildWorldMoments(data, buildHourlyOnly(data, 24, now), now);
    expect(moments[0].snowCover).toBe(0);
    expect(moments[moments.length - 1].snowCover).toBeGreaterThan(0.9);
    expect(Math.max(...moments.map((m) => m.snow))).toBeGreaterThan(0.3);
  });
});

describe('Mischen', () => {
  const a = idleMoment(NOON, FREIBURG);
  const b = { ...a, temperature: 20, cloud: 1, rain: 1 };

  it('gleitet zwischen zwei Stunden und klemmt an den Enden', () => {
    expect(mixMoments(a, b, 0.5).temperature).toBe(16);
    expect(momentAt([a, b], 0.25)?.rain).toBe(0.25);
    expect(momentAt([a, b], -4)).toEqual(a);
    expect(momentAt([a, b], 9)).toEqual(b);
    expect(momentAt([], 0)).toBeNull();
  });

  it('erkennt gleiche und verschiedene Bilder', () => {
    expect(momentDistance(a, a)).toBe(0);
    expect(momentDistance(a, b)).toBe(1);
  });
});
