import { describe, expect, it } from 'vitest';
import type { SnowLine } from './winter';
import { LINE_CHART, snowLineChart } from './winterChart';

const TZ = 'Europe/Berlin';
const START = Date.UTC(2026, 11, 22, 13); // 14:00 in Berlin

function makeLine(height: (i: number) => number, elevation = 290, wet: (i: number) => boolean = () => false): SnowLine {
  const points = Array.from({ length: 48 }, (_, i) => ({
    time: new Date(START + i * 3600_000),
    height: height(i),
    wet: wet(i),
  }));
  return { points, now: points[0].height, elevation, trend: 'sinkt bis morgen 6 Uhr auf 400 m', estimated: false };
}

describe('snowLineChart', () => {
  it('zeichnet höhere Grenzen weiter oben, Ort und Linie liegen im Bild', () => {
    const chart = snowLineChart(makeLine((i) => 1400 - i * 20), TZ);
    expect(chart.points[0].x).toBe(LINE_CHART.left);
    expect(chart.points[47].x).toBe(LINE_CHART.right);
    expect(chart.points[0].y).toBeLessThan(chart.points[47].y);
    expect(chart.yPlace).toBeGreaterThan(chart.points[47].y);
    for (const y of [chart.yPlace, ...chart.points.map((p) => p.y)]) {
      expect(y).toBeGreaterThanOrEqual(LINE_CHART.top);
      expect(y).toBeLessThanOrEqual(LINE_CHART.bottom);
    }
  });

  it('beschriftet runde Höhen, höchstens fünf', () => {
    expect(snowLineChart(makeLine((i) => 1400 - i * 20), TZ).ticks.map((t) => t.label)).toEqual(['500 m', '1.000 m', '1.500 m']);
    for (const top of [300, 900, 2500, 4000]) {
      const { ticks } = snowLineChart(makeLine(() => top), TZ);
      expect(ticks.length).toBeGreaterThan(0);
      expect(ticks.length).toBeLessThanOrEqual(5);
    }
  });

  it('hält Grenzen unter dem Meer am Boden', () => {
    const chart = snowLineChart(makeLine(() => -300, 20), TZ);
    expect(chart.points[0].y).toBe(LINE_CHART.bottom);
  });

  it('nennt jetzt, Mittag und neue Tage, am rechten Rand nichts mehr', () => {
    // The second noon is two hours before the end, no label fits there
    expect(snowLineChart(makeLine(() => 800), TZ).hours.map((h) => h.label)).toEqual(['jetzt', 'Mi', '12 Uhr', 'Do']);
  });

  it('fasst Stunden mit Niederschlag zusammen', () => {
    const { wet } = snowLineChart(makeLine(() => 800, 290, (i) => (i >= 4 && i < 8) || i === 20), TZ);
    expect(wet).toHaveLength(2);
    expect(wet[0].width).toBeCloseTo(wet[1].width * 4, 0);
  });
});
