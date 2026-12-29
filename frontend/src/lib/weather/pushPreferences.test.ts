import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PUSH_PREFERENCES,
  describeWeatherPush,
  isPollenModelSelected,
  isPollenSelected,
  parsePollenTypes,
  togglePollenType,
} from './pushPreferences';

describe('pollen selection', () => {
  it('parses the stored list', () => {
    expect(parsePollenTypes('Birke, Graeser')).toEqual(['Birke', 'Graeser']);
    expect(parsePollenTypes('')).toEqual([]);
    expect(parsePollenTypes(null)).toEqual([]);
  });

  it('toggles keys and keeps them in bloom order', () => {
    expect(togglePollenType('Graeser', 'Hasel')).toBe('Hasel,Graeser');
    expect(togglePollenType('Hasel,Graeser', 'Hasel')).toBe('Graeser');
  });

  it('shows every plant while nothing is selected', () => {
    expect(isPollenSelected('', 'Birke')).toBe(true);
    expect(isPollenSelected('Graeser', 'Birke')).toBe(false);
    expect(isPollenSelected('Birke', 'Birke')).toBe(true);
  });

  it('maps Open-Meteo pollen types onto the same selection', () => {
    expect(isPollenModelSelected('Birke', 'birch')).toBe(true);
    expect(isPollenModelSelected('Birke', 'grass')).toBe(false);
    expect(isPollenModelSelected('', 'grass')).toBe(true);
  });
});

describe('describeWeatherPush', () => {
  it('nennt, was an ist', () => {
    expect(describeWeatherPush({ ...DEFAULT_PUSH_PREFERENCES, report_time: '06:30' })).toBe('Bericht um 06:30 Uhr, Warnungen, Regen, Gewitter');
  });

  it('sagt, wenn nichts kommt', () => {
    expect(describeWeatherPush({ ...DEFAULT_PUSH_PREFERENCES, report_enabled: false, warnings_enabled: false, rain_enabled: false, storm_enabled: false })).toBe('Keine Meldungen');
  });
});
