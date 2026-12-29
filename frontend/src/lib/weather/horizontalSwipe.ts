import { SWIPE_EDGE_PX, gestureAxis, swipeDirection, type GestureAxis } from './gestures';

export interface HorizontalSwipeOptions {
  /** Horizontal finger travel for moving along, 0 on release */
  onDrag?: (dx: number) => void;
  /** 1: swiped left (next place), -1: to the right */
  onSwipe: (direction: 1 | -1) => void;
}

/**
 * Gestures that start there belong to the element itself: inputs, maps,
 * horizontally scrolling strips and everything with its own drag gestures via
 * touch-action pan-y/none (time header, charts, tides).
 */
export function ownsHorizontalGesture(target: EventTarget | null, root: Element): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== root) {
    if (el.matches('input, select, textarea, canvas, .maplibregl-map, [data-swipe-ignore]')) {
      return true;
    }
    const style = getComputedStyle(el);
    if (style.touchAction === 'none' || style.touchAction === 'pan-y') return true;
    if (
      (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      el.scrollWidth > el.clientWidth + 1
    ) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Horizontal swiping on an area; vertical scrolling stays untouched.
 * Returns what switches it off again.
 */
export function horizontalSwipe(node: HTMLElement, options: HorizontalSwipeOptions): () => void {
  let tracking = false;
  let axis: GestureAxis = 'pending';
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let dy = 0;

  function stop() {
    if (tracking && axis === 'horizontal') options.onDrag?.(0);
    tracking = false;
  }

  function onStart(event: TouchEvent) {
    tracking = false;
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (touch.clientX < SWIPE_EDGE_PX || touch.clientX > window.innerWidth - SWIPE_EDGE_PX) return;
    if (ownsHorizontalGesture(event.target, node)) return;
    tracking = true;
    axis = 'pending';
    startX = touch.clientX;
    startY = touch.clientY;
    dx = 0;
    dy = 0;
  }

  function onMove(event: TouchEvent) {
    if (!tracking) return;
    const touch = event.touches[0];
    dx = touch.clientX - startX;
    dy = touch.clientY - startY;
    if (axis === 'pending') {
      axis = gestureAxis(dx, dy);
      if (axis === 'vertical') tracking = false;
      if (axis !== 'horizontal') return;
    }
    options.onDrag?.(dx);
  }

  function onEnd() {
    if (!tracking) return;
    const direction = axis === 'horizontal' ? swipeDirection(dx, dy) : 0;
    stop();
    if (direction !== 0) options.onSwipe(direction);
  }

  node.addEventListener('touchstart', onStart, { passive: true });
  node.addEventListener('touchmove', onMove, { passive: true });
  node.addEventListener('touchend', onEnd);
  node.addEventListener('touchcancel', stop);

  return () => {
    stop();
    node.removeEventListener('touchstart', onStart);
    node.removeEventListener('touchmove', onMove);
    node.removeEventListener('touchend', onEnd);
    node.removeEventListener('touchcancel', stop);
  };
}
