/**
 * Touch gestures of the weather page: pull down to refresh and
 * swipe horizontally between the GPS location and favorites.
 */

/** From this (damped) pull distance, releasing triggers the refresh */
export const PULL_TRIGGER_PX = 64;
const PULL_MAX_PX = 110;
const PULL_RESISTANCE = 0.5;

/** Only from this finger movement on is it clear whether it is horizontal or vertical */
const GESTURE_SLOP_PX = 10;

/** Minimum distance for swiping; steeper than 1:2 counts as scrolling */
export const SWIPE_MIN_PX = 60;

/** Distance from the screen edge within which the system's back gesture takes priority */
export const SWIPE_EDGE_PX = 24;

export type GestureAxis = 'pending' | 'horizontal' | 'vertical';

/** Damped pull distance: the circle follows the finger half as far, capped at the top. */
export function dampPull(dy: number): number {
  if (!(dy > 0)) return 0;
  return Math.min(PULL_MAX_PX, dy * PULL_RESISTANCE);
}

/** Direction of the gesture once the finger has moved noticeably. */
export function gestureAxis(dx: number, dy: number): GestureAxis {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < GESTURE_SLOP_PX) return 'pending';
  return ax > ay ? 'horizontal' : 'vertical';
}

/** 1: swiped left (next place), -1: swiped right (previous), 0: no swipe. */
export function swipeDirection(dx: number, dy: number): 1 | -1 | 0 {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < 2 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/**
 * Neighboring page without wrapping around. A searched place is in no list (current -1):
 * then it goes into the list at the front or the back.
 */
export function adjacentPage(current: number, count: number, step: 1 | -1): number | null {
  if (count <= 0) return null;
  if (current < 0 || current >= count) return step > 0 ? 0 : count - 1;
  const next = current + step;
  return next >= 0 && next < count ? next : null;
}
