import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageColors } from './pageColors';
import type { Rgb } from './palette';

const lake: [Rgb, Rgb, Rgb] = [[0, 0, 1], [0, 0, 0.8], [0, 0, 0.6]];
const show = { deep: [[1, 0, 0], [0.8, 0, 0], [0.6, 0, 0]] as [Rgb, Rgb, Rgb], floor: [0.2, 0.2, 0.2] as Rgb };
const value = (name: string) => document.documentElement.style.getPropertyValue(name);

describe('PageColors', () => {
  const colors = new PageColors();
  afterEach(() => {
    vi.restoreAllMocks();
    colors.clear();
  });

  it('wandert beim Scrollen vom See zum Schauspiel, die Karten stehen immer im Schauspiel', () => {
    colors.setSky([0, 0, 0], [0, 0, 0], [0, 0, 0], lake);
    colors.setShow(show);
    expect(value('--wx-deep-0')).toBe('0 0 255');
    expect(value('--wx-show-0')).toBe('255 0 0');
    expect(value('--wx-floor')).toBe('rgb(51 51 51)');
    colors.setBelow(0.5);
    expect(value('--wx-deep-0')).toBe('128 0 128');
    colors.setBelow(1);
    expect(value('--wx-deep-0')).toBe('255 0 0');
  });

  it('schreibt nur, was sich geändert hat', () => {
    colors.setSky([0, 0, 0], [0, 0, 0], [0, 0, 0], lake);
    colors.setShow(show);
    const write = vi.spyOn(document.documentElement.style, 'setProperty');
    colors.setSky([0, 0, 0], [0, 0, 0], [0, 0, 0], lake);
    colors.setShow(show);
    colors.setBelow(0.001);
    expect(write).not.toHaveBeenCalled();
  });

  it('räumt beim Verlassen der Seite auf', () => {
    colors.setShow(show);
    colors.clear();
    expect(value('--wx-show-0')).toBe('');
    expect(value('--wx-floor')).toBe('');
  });
});
