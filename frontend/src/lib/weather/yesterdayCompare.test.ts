import { describe, expect, it } from 'vitest';
import { compareDays } from './yesterdayCompare';

describe('compareDays', () => {
  it('nennt den Unterschied zu gestern und zu morgen', () => {
    expect(compareDays({ yesterday: 18, today: 14, tomorrow: 17 })).toBe(
      'Heute 4 Grad kälter als gestern, morgen 3 Grad wärmer als heute.',
    );
  });

  it('fasst kleine Unterschiede zusammen', () => {
    expect(compareDays({ yesterday: 14.4, today: 14, tomorrow: 15.2 })).toBe(
      'Heute ähnlich warm wie gestern, morgen ähnlich warm wie heute.',
    );
  });

  it('kommt ohne morgen aus', () => {
    expect(compareDays({ yesterday: 10, today: 13, tomorrow: null })).toBe('Heute 3 Grad wärmer als gestern.');
  });

  it('schweigt ohne Vergleichswert', () => {
    expect(compareDays(null)).toBeNull();
    expect(compareDays({ yesterday: null, today: 13, tomorrow: 14 })).toBeNull();
  });
});
