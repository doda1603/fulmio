import { describe, expect, it } from 'vitest';
import {
  PULL_TRIGGER_PX,
  SWIPE_MIN_PX,
  adjacentPage,
  dampPull,
  gestureAxis,
  swipeDirection,
} from './gestures';

describe('dampPull', () => {
  it('ignores upward and missing movement', () => {
    expect(dampPull(-40)).toBe(0);
    expect(dampPull(0)).toBe(0);
    expect(dampPull(Number.NaN)).toBe(0);
  });

  it('halves the finger distance and caps it', () => {
    expect(dampPull(100)).toBe(50);
    expect(dampPull(2 * PULL_TRIGGER_PX)).toBe(PULL_TRIGGER_PX);
    expect(dampPull(10_000)).toBeLessThan(200);
  });
});

describe('gestureAxis', () => {
  it('waits until the finger moved past the slop', () => {
    expect(gestureAxis(4, 6)).toBe('pending');
  });

  it('picks the dominant axis', () => {
    expect(gestureAxis(30, 8)).toBe('horizontal');
    expect(gestureAxis(-30, 8)).toBe('horizontal');
    expect(gestureAxis(8, 30)).toBe('vertical');
  });
});

describe('swipeDirection', () => {
  it('maps a left swipe to the next page and a right swipe to the previous one', () => {
    expect(swipeDirection(-SWIPE_MIN_PX - 1, 5)).toBe(1);
    expect(swipeDirection(SWIPE_MIN_PX + 1, 5)).toBe(-1);
  });

  it('rejects short or steep movements', () => {
    expect(swipeDirection(-SWIPE_MIN_PX + 1, 0)).toBe(0);
    expect(swipeDirection(-100, 60)).toBe(0);
  });
});

describe('adjacentPage', () => {
  it('steps without wrapping around', () => {
    expect(adjacentPage(1, 3, 1)).toBe(2);
    expect(adjacentPage(1, 3, -1)).toBe(0);
    expect(adjacentPage(2, 3, 1)).toBeNull();
    expect(adjacentPage(0, 3, -1)).toBeNull();
  });

  it('enters the list from a location that is not in it', () => {
    expect(adjacentPage(-1, 3, 1)).toBe(0);
    expect(adjacentPage(-1, 3, -1)).toBe(2);
  });

  it('has nothing to step to in an empty list', () => {
    expect(adjacentPage(-1, 0, 1)).toBeNull();
  });
});
