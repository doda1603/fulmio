import { describe, expect, it } from 'vitest';
import type { OfficialWeatherWarning } from './officialWarnings';
import { placeNotices } from './placeNotices';
import type { WeatherHazard } from './types';

const hazard = (id: string, level: WeatherHazard['level'] = 'watch', extra: Partial<WeatherHazard> = {}) =>
  ({ id: `${id}-1`, level, title: id, description: '', icon: 'wind', ...extra }) as WeatherHazard;
const warning = (event: string, scope: 'local' | 'country' = 'local') =>
  ({ id: event, event, headline: event, severity: 'Severe', scope }) as unknown as OfficialWeatherWarning;
const titles = (list: WeatherHazard[]) => list.map((h) => h.title);

describe('placeNotices', () => {
  it('nimmt Wind und Zellen aus den Messdaten, alles andere aus den gezeigten Stunden', () => {
    const measured = [hazard('wind-today'), hazard('rain-today', 'warning'), hazard('konrad-cell-a')];
    const shown = [hazard('wind-today', 'warning'), hazard('heat-today')];
    expect(titles(placeNotices(measured, shown))).toEqual(['wind-today', 'konrad-cell-a', 'heat-today']);
  });

  it('lässt weg, was eine eigene Karte hat', () => {
    const shown = ['ice-today', 'ice-freezing-rain', 'snow-today', 'rain-soon', 'thunder-fallback-pressure'].map((id) =>
      hazard(id, 'warning'),
    );
    expect(placeNotices(shown, shown)).toEqual([]);
    expect(placeNotices([hazard('wind-today', 'warning', { official: true })], [])).toEqual([]);
  });

  it('zeigt je Thema nur einen Hinweis, das Dringende zuerst', () => {
    const shown = [hazard('rain-moderate'), hazard('heat-today'), hazard('rain-today', 'warning')];
    expect(titles(placeNotices([], shown))).toEqual(['rain-today', 'heat-today']);
  });

  it('schweigt zu Themen, vor denen amtlich gewarnt wird, aber nicht zu Warnungen fürs ganze Land', () => {
    const measured = [hazard('wind-today', 'warning')];
    expect(placeNotices(measured, [], [warning('SCHWERE STURMBÖEN')])).toEqual([]);
    expect(placeNotices(measured, [], [warning('Orange Wind Warning')])).toEqual([]);
    expect(titles(placeNotices(measured, [], [warning('Orange Wind Warning', 'country')]))).toEqual(['wind-today']);
  });

  it('meldet eine Gewitterzelle auch bei amtlicher Warnung und dann ohne Wahrscheinlichkeiten', () => {
    const cell = [hazard('konrad-cell-a', 'warning')];
    const shown = [hazard('thunder-today', 'warning'), hazard('lightning-window', 'warning')];
    expect(titles(placeNotices(cell, shown, [warning('SCHWERES GEWITTER')]))).toEqual(['konrad-cell-a']);
    expect(titles(placeNotices(cell, shown))).toEqual(['konrad-cell-a']);
  });
});
