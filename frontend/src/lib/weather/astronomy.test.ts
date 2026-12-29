import { describe, it, expect } from 'vitest';
import { getFeelsLikeTemperature } from './astronomy';

describe('getFeelsLikeTemperature', () => {
  it('differs from air temperature in mild windy-humid conditions', () => {
    const result = getFeelsLikeTemperature(15, 20, 65);
    expect(result.feelsLike).not.toBe(15);
    expect(result.type).not.toBe('normal');
  });

  it('uses wind chill when cold and windy', () => {
    const result = getFeelsLikeTemperature(2, 25, 50);
    expect(result.type).toBe('wind_chill');
    expect(result.feelsLike).toBeLessThan(2);
  });

  it('reports heat index when hot and humid', () => {
    const result = getFeelsLikeTemperature(32, 5, 75);
    expect(result.type).toBe('heat_index');
    expect(result.feelsLike).toBeGreaterThan(32);
  });
});
