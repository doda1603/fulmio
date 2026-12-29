import { expect, it } from 'vitest';
import { formatVisibility } from './utils';

it('schreibt Sichtweiten in Metern, Kilometern mit Komma und ab 10 km ganz', () => {
  expect(formatVisibility(412.4)).toBe('412 m');
  expect(formatVisibility(4200)).toBe('4,2 km');
  expect(formatVisibility(24140)).toBe('24 km');
});
