import { describe, it, expect } from 'vitest';
import { buildShareDay, defaultShareDay, shareDayChoices } from './shareDay';
import { consensusFor, DAY_KEYS, local, makeData, plain, setHours, setRain } from './__tests__/shareTestData';

const morning = local(0, 10, 30);

describe('shareDayChoices', () => {
  it('bietet jeden Tag mit Daten an, mit Konsens nur dessen Tage', () => {
    const choices = shareDayChoices(makeData(), null, morning);
    expect(choices).toHaveLength(16);
    expect(choices[0]).toEqual({ key: '2026-12-07', label: 'Heute', dateLabel: '07.12.' });
    expect(shareDayChoices(makeData(), consensusFor(14), morning)).toHaveLength(14);
  });

  it('wählt heute vor, ab 18 Uhr morgen', () => {
    const data = makeData();
    const choices = shareDayChoices(data, null, morning);
    expect(defaultShareDay(choices, data, morning)).toBe('2026-12-07');
    expect(defaultShareDay(choices, data, local(0, 19))).toBe('2026-12-08');
    expect(defaultShareDay([], data, morning)).toBeNull();
  });
});

describe('buildShareDay', () => {
  it('nennt Ort, Tag und Spanne', () => {
    const day = buildShareDay(makeData(), null, DAY_KEYS[1], morning)!;
    expect(day.place).toBe('Köln');
    expect(day.dateLine).toBe('Morgen · Dienstag, 8. Dezember');
    expect(day.range).toBe('8° / 2°');
    expect(day.fileName).toBe('wetter-koeln-2026-12-08.jpg');
    expect(buildShareDay(makeData(), null, DAY_KEYS[3], morning)!.dateLine).toBe('Donnerstag, 10. Dezember');
  });

  it('legt 24 Stunden in die Kurve und beschriftet jede dritte', () => {
    const data = makeData();
    for (let h = 0; h < 24; h++) data.hourly.temperature![24 + h] = h < 14 ? h / 2 : 7 - (h - 14) / 2;
    const day = buildShareDay(data, null, DAY_KEYS[1], morning)!;
    expect(day.hours).toHaveLength(24);
    expect(day.hours.filter((h) => h.label).map((h) => h.label)).toEqual([
      '0 Uhr',
      '3 Uhr',
      '6 Uhr',
      '9 Uhr',
      '12 Uhr',
      '15 Uhr',
      '18 Uhr',
      '21 Uhr',
    ]);
    const warmest = day.hours.reduce((a, b) => (b.temperature > a.temperature ? b : a));
    expect(warmest.y).toBeCloseTo(0, 5);
    expect(warmest.x).toBeCloseTo(14 / 23, 5);
  });

  it('markiert vergangene Stunden von heute', () => {
    const day = buildShareDay(makeData(), null, DAY_KEYS[0], local(0, 13, 30))!;
    expect(day.hours.filter((h) => h.past)).toHaveLength(13);
  });

  it('zeigt Regen je Stunde und skaliert die Balken', () => {
    const data = makeData();
    setRain(data, 2, 80, 18);
    const day = buildShareDay(data, null, DAY_KEYS[2], morning)!;
    expect(day.hours[13].precipitation).toBeCloseTo(3, 5);
    expect(day.rainScale).toBeCloseTo(3, 5);
    expect(day.facts[0]).toEqual({ icon: 'drop', label: 'Niederschlag · 80 %', value: 'Regen · 18 mm' });
    expect(day.hours[13].kind).toBe('liquid');
    expect(day.precipKinds).toEqual(['liquid']);
    expect(buildShareDay(makeData(), null, DAY_KEYS[2], morning)!.rainScale).toBe(2);
  });

  it('listet die Werte des Tages', () => {
    const day = buildShareDay(makeData(), consensusFor(7), DAY_KEYS[1], morning)!;
    expect(day.facts.map((f) => f.label)).toEqual([
      'Niederschlag',
      'Sonne',
      'Wind',
      'Sonne auf / unter',
      'UV-Index',
      'Vorhersage',
    ]);
    expect(day.facts.find((f) => f.label === 'Wind')?.value).toBe('15 km/h aus SW, Böen 25');
    expect(day.facts.find((f) => f.label === 'Vorhersage')?.value).toBe('Modelle sehr einig · 80');
    expect(day.source).toBe('Tageswerte aus 3 Wettermodellen');
  });

  it('teilt Tageszeiten und schreibt einen Text', () => {
    const day = buildShareDay(makeData(), null, DAY_KEYS[1], morning)!;
    expect(day.parts.map((p) => p?.label)).toEqual(['Morgens', 'Mittags', 'Abends', 'Nachts']);
    const lines = day.text.split('\n');
    expect(lines[0]).toBe('Wetter in Köln, Morgen, Dienstag, 8. Dezember:');
    expect(lines[2]).toBe('');
    expect(lines[3]).toBe('8° / 2°, trocken');
    expect(lines[4]).toBe('Morgens 6°, Mittags 6°, Abends 6°, Nachts 6°');
    expect(lines).toContain('Sonne: 3,0 Std.');
  });

  it('nennt die Menge je Tageszeit, im Bild und im Text', () => {
    const data = makeData();
    setRain(data, 1, 80, 3.6);
    const day = buildShareDay(data, null, DAY_KEYS[1], morning)!;
    expect(day.parts.map((p) => p?.amount)).toEqual([null, '3,6 mm', null, null]);
    expect(day.text.split('\n')[4]).toBe('Morgens 6°, Mittags 6° (3,6 mm), Abends 6°, Nachts 6°');
  });

  it('gibt null für Tage ohne Daten', () => {
    expect(buildShareDay(makeData(), null, '2027-01-30', morning)).toBeNull();
  });

  it('nimmt Stunden aus dem Konsens', () => {
    const hourly = makeData();
    hourly.hourly.temperature!.fill(15);
    const day = buildShareDay(makeData(), consensusFor(7), DAY_KEYS[1], morning, hourly)!;
    expect(day.hours[5].temperature).toBe(15);
    expect(day.source).toBe('Konsens aus 3 Wettermodellen und ihren Ensembles');
    expect(plain(shareDayChoices(makeData(), consensusFor(7), morning, hourly)[2].label)).toBe('Mi');
  });

  it('nennt Schnee und Regen und färbt die Stunden nach Art', () => {
    const data = makeData();
    data.daily.precipitationProbabilityMax![1] = 95;
    data.daily.precipitationSum![1] = 12;
    data.daily.snowfallSum![1] = 4;
    setHours(data, 1, 6, 12, { snow: 1, temp: -2 });
    setHours(data, 1, 12, 18, { rain: 1, temp: 4 });
    const day = buildShareDay(data, null, DAY_KEYS[1], morning)!;
    expect(day.facts[0]).toEqual({ icon: 'snowflake', label: 'Niederschlag · 95 %', value: 'Gemischt · 12 mm' });
    expect(day.hours[8].kind).toBe('snow');
    expect(day.hours[14].kind).toBe('liquid');
    expect(day.precipKinds).toEqual(['liquid', 'snow']);
    expect(day.summary).toMatch(/ Erst Schnee, ab Mittag Regen, zusammen 12 mm\.$/);
    expect(day.text.split('\n')[3]).toBe('8° / 2°, erst Schnee, ab Mittag Regen (95 %, 12 mm)');
  });
});
