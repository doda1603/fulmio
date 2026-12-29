import { describe, it, expect } from 'vitest';
import {
  daysAgoLabel,
  hasForecastSkill,
  SKILL_CHART,
  skillChart,
  skillHeadline,
  skillLeads,
  skillMetrics,
  skillSubtitle,
} from './forecastSkill';
import type { CalibrationSkill } from './stationData';

const station = { name: 'Hamm', distance_km: 6.8, height_m: 60 };

const skill = (over: Partial<CalibrationSkill> = {}): CalibrationSkill => ({
  temp_mae: 1.2,
  high_hits: 38,
  high_days: 45,
  hit_degrees: 2,
  rain_hits: 40,
  rain_days: 45,
  leads: [1.2, 1.5, 1.9, 2.2, 2.5, 2.8, 3.1].map((temp_mae, i) => ({ lead: i + 1, temp_mae })),
  recent: [],
  ...over,
});

/** Days from 1.11.2026, forecast and measurement per day */
const recent = (pairs: [number, number][]) =>
  pairs.map(([forecast, measured], i) => ({
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
    forecast,
    measured,
  }));

describe('skillSubtitle', () => {
  it('nennt Zeitraum, Station und Entfernung', () => {
    expect(skillSubtitle(45, station)).toBe('Letzte 45 Tage · Messstation Hamm, 7 km');
    expect(skillSubtitle(undefined, station)).toBe('Messstation Hamm, 7 km');
    expect(skillSubtitle(30, { ...station, distance_km: 0.4 })).toBe('Letzte 30 Tage · Messstation Hamm, unter 1 km');
  });
});

describe('skillHeadline und skillMetrics', () => {
  it('schreibt den mittleren Fehler mit deutschem Komma', () => {
    expect(skillHeadline(skill())).toBe('Für den nächsten Tag lag sie im Schnitt 1,2° daneben.');
    expect(skillHeadline(skill({ temp_mae: 2 }))).toBe('Für den nächsten Tag lag sie im Schnitt 2,0° daneben.');
  });

  it('zählt Treffer in Tagen', () => {
    expect(skillMetrics(skill())).toEqual([
      { label: 'Auf 2° genau', value: '38 von 45 Tagen' },
      { label: 'Regen ja oder nein', value: '40 von 45 Tagen' },
    ]);
    expect(skillMetrics(skill({ high_hits: 1, high_days: 1, rain_days: 0 }))).toEqual([
      { label: 'Auf 2° genau', value: '1 von 1 Tag' },
    ]);
  });
});

describe('skillLeads', () => {
  it('zeigt morgen, in 3 und in 6 Tagen', () => {
    const leads = skillLeads(skill())!;
    expect(leads.title).toBe('Je weiter voraus, desto ungenauer');
    expect(leads.rows.map((r) => [r.label, r.value])).toEqual([
      ['Morgen', '±1,2°'],
      ['In 3 Tagen', '±1,9°'],
      ['In 6 Tagen', '±2,8°'],
    ]);
    // Scale: 2.8 × 1.15 = 3.22
    expect(leads.rows[2].fraction).toBeCloseTo(2.8 / 3.22, 5);
    expect(leads.rows[0].fraction).toBeCloseTo(1.2 / 3.22, 5);
  });

  it('lässt kleine Fehler klein aussehen', () => {
    const leads = skillLeads(skill({ leads: [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2].map((temp_mae, i) => ({ lead: i + 1, temp_mae })) }))!;
    expect(leads.rows[2].fraction).toBeCloseTo(1.1 / 3, 5);
  });

  it('behauptet keinen Anstieg, den die Zahlen nicht zeigen', () => {
    const flat = skillLeads(skill({ leads: [1, 3, 6].map((lead) => ({ lead, temp_mae: 1.5 })) }))!;
    expect(flat.title).toBe('Fehler je Vorlauf');
    const dip = skillLeads(skill({ leads: [{ lead: 1, temp_mae: 2 }, { lead: 3, temp_mae: 1.4 }, { lead: 6, temp_mae: 2.6 }] }))!;
    expect(dip.title).toBe('Fehler je Vorlauf');
  });

  it('kommt mit fehlenden Vorläufen zurecht', () => {
    const two = skillLeads(skill({ leads: [{ lead: 1, temp_mae: 1 }, { lead: 3, temp_mae: 2 }] }))!;
    expect(two.rows.map((r) => r.lead)).toEqual([1, 3]);
    expect(skillLeads(skill({ leads: [{ lead: 1, temp_mae: 1 }] }))).toBeNull();
    expect(skillLeads(skill({ leads: [] }))).toBeNull();
  });
});

describe('daysAgoLabel', () => {
  it('zählt Kalendertage', () => {
    expect(daysAgoLabel('2026-11-13', '2026-11-14')).toBe('gestern');
    expect(daysAgoLabel('2026-10-31', '2026-11-14')).toBe('vor 14 Tagen');
    expect(daysAgoLabel('2026-11-14', '2026-11-14')).toBe('heute');
    // Stays at whole days across the clock change
    expect(daysAgoLabel('2026-10-24', '2026-10-26')).toBe('vor 2 Tagen');
  });
});

describe('skillChart', () => {
  it('verteilt die Tage gleichmäßig und setzt Wärmeres nach oben', () => {
    const chart = skillChart(recent([[10, 12], [14, 13], [8, 8]]), '2026-11-04')!;
    expect(chart.days.map((d) => d.x)).toEqual([SKILL_CHART.left, (SKILL_CHART.left + SKILL_CHART.right) / 2, SKILL_CHART.right]);
    const [first, second, third] = chart.days;
    expect(first.yMeasured).toBeLessThan(first.yForecast); // 12° is above 10°
    expect(second.yForecast).toBeLessThan(second.yMeasured);
    expect(third.yForecast).toBe(third.yMeasured);
    // 8 to 14 fills exactly the minimum range
    expect(second.yForecast).toBe(SKILL_CHART.top);
    expect(third.yMeasured).toBe(SKILL_CHART.bottom);
  });

  it('beschriftet die Enden nach dem Datum und nennt den größten Abstand', () => {
    const chart = skillChart(recent([[10, 12], [14, 13], [8, 8]]), '2026-11-04')!;
    expect(chart.firstLabel).toBe('vor 3 Tagen');
    expect(chart.lastLabel).toBe('gestern');
    expect(chart.summary).toBe(
      'Höchstwerte der letzten 3 Tage, vorhergesagt und gemessen. Größter Abstand 2,0° am 1.11.',
    );
  });

  it('hält die Skala bei kleinen Unterschieden weit', () => {
    const chart = skillChart(recent([[10, 10.5], [10.2, 10]]), '2026-11-03')!;
    const ys = chart.days.flatMap((d) => [d.yForecast, d.yMeasured]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(8);
  });

  it('zeichnet höchstens drei Hilfslinien auf runden Gradzahlen', () => {
    const narrow = skillChart(recent([[9, 10], [12, 14]]), '2026-11-03')!;
    expect(narrow.ticks.length).toBeGreaterThan(0);
    expect(narrow.ticks.length).toBeLessThanOrEqual(3);
    const wide = skillChart(recent([[-4, -2], [18, 21]]), '2026-11-03')!;
    expect(wide.ticks.map((t) => t.label)).toEqual(['0°', '10°', '20°']);
    for (const t of wide.ticks) {
      expect(t.y).toBeGreaterThanOrEqual(SKILL_CHART.top);
      expect(t.y).toBeLessThanOrEqual(SKILL_CHART.bottom);
    }
  });

  it('braucht mindestens zwei Tage', () => {
    expect(skillChart(recent([[10, 12]]), '2026-11-02')).toBeNull();
    expect(skillChart([], '2026-11-02')).toBeNull();
  });
});

describe('hasForecastSkill', () => {
  it('verlangt Station und Auswertung', () => {
    expect(hasForecastSkill(null)).toBe(false);
    expect(hasForecastSkill({ available: true, station })).toBe(false);
    expect(hasForecastSkill({ available: true, skill: skill() })).toBe(false);
    expect(hasForecastSkill({ available: true, station, skill: skill({ high_days: 0 }) })).toBe(false);
    expect(hasForecastSkill({ available: true, station, skill: skill() })).toBe(true);
  });
});
