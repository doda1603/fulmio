import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMinuteClock } from './clock';

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('minute clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-20T10:15:30Z'));
  });

  afterEach(() => {
    setHidden(false);
    vi.useRealTimers();
  });

  it('ticks exactly at the minute boundary', () => {
    const values: Date[] = [];
    const unsubscribe = createMinuteClock().subscribe((d) => values.push(d));
    const initial = values.length;

    vi.advanceTimersByTime(29_999);
    expect(values.length).toBe(initial);

    vi.advanceTimersByTime(1);
    expect(values.length).toBe(initial + 1);
    expect(values.at(-1)!.toISOString()).toBe('2026-10-20T10:16:00.000Z');

    vi.advanceTimersByTime(60_000);
    expect(values.at(-1)!.toISOString()).toBe('2026-10-20T10:17:00.000Z');

    unsubscribe();
    vi.advanceTimersByTime(180_000);
    expect(values.at(-1)!.toISOString()).toBe('2026-10-20T10:17:00.000Z');
  });

  it('pauses while hidden and ticks immediately when visible again', () => {
    const values: Date[] = [];
    const unsubscribe = createMinuteClock().subscribe((d) => values.push(d));

    setHidden(true);
    const countHidden = values.length;
    vi.advanceTimersByTime(5 * 60_000);
    expect(values.length).toBe(countHidden);

    setHidden(false);
    expect(values.length).toBe(countHidden + 1);
    expect(values.at(-1)!.toISOString()).toBe('2026-10-20T10:20:30.000Z');

    vi.advanceTimersByTime(30_000);
    expect(values.at(-1)!.toISOString()).toBe('2026-10-20T10:21:00.000Z');
    unsubscribe();
  });
});
