import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useState } from 'react';
import { PULL_TRIGGER_PX, dampPull, gestureAxis, type GestureAxis } from '$lib/weather/gestures';
import { Icon } from '../ui/Icon';
import styles from './WeatherPullToRefresh.module.css';

interface Props {
  onRefresh: () => Promise<unknown>;
  /** e.g. while an overlay is open or something is already loading */
  disabled?: boolean;
}

interface Pull {
  /** Way of the circle in px */
  pull: number;
  dragging: boolean;
  refreshing: boolean;
}

interface PullOptions {
  isDisabled: () => boolean;
  refresh: () => Promise<unknown>;
  /** Draws where the gesture stands */
  show: (pull: Pull) => void;
}

const REST: Pull = { pull: 0, dragging: false, refreshing: false };

// Only in the installed app: in a browser tab, the browser does its own pull to refresh
function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * Follows the finger. The gesture keeps its state here and not in React: a quick pull is
 * over before anything was drawn. Returns how to stop.
 */
function watchPull({ isDisabled, refresh, show }: PullOptions): () => void {
  let tracking = false;
  let axis: GestureAxis = 'pending';
  let startX = 0;
  let startY = 0;
  let now = REST;

  function change(next: Partial<Pull>) {
    now = { ...now, ...next };
    show(now);
  }

  function reset() {
    tracking = false;
    change({ dragging: false, pull: now.refreshing ? now.pull : 0 });
  }

  function onStart(event: TouchEvent) {
    tracking = false;
    if (isDisabled() || now.refreshing || event.touches.length !== 1) return;
    if (window.scrollY > 0 || !isStandalone()) return;
    tracking = true;
    axis = 'pending';
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
  }

  function onMove(event: TouchEvent) {
    if (!tracking) return;
    const dx = event.touches[0].clientX - startX;
    const dy = event.touches[0].clientY - startY;
    if (axis === 'pending') {
      axis = gestureAxis(dx, dy);
      if (axis === 'pending') return;
      if (axis === 'horizontal' || dy < 0) {
        reset();
        return;
      }
    }
    if (window.scrollY > 0) {
      reset();
      return;
    }
    change({ dragging: true, pull: dampPull(dy) });
    // No rubber banding and no scrolling while the circle is being pulled
    if (event.cancelable) event.preventDefault();
  }

  async function onEnd() {
    if (!tracking) return;
    tracking = false;
    if (now.pull < PULL_TRIGGER_PX) {
      change({ dragging: false, pull: 0 });
      return;
    }
    change({ dragging: false, refreshing: true, pull: PULL_TRIGGER_PX });
    navigator.vibrate?.(10);
    try {
      await refresh();
    } finally {
      change({ refreshing: false, pull: 0 });
    }
  }

  window.addEventListener('touchstart', onStart, { passive: true });
  window.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('touchend', onEnd);
  window.addEventListener('touchcancel', reset);
  return () => {
    window.removeEventListener('touchstart', onStart);
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('touchend', onEnd);
    window.removeEventListener('touchcancel', reset);
  };
}

export function WeatherPullToRefresh({ onRefresh, disabled = false }: Props) {
  const [{ pull, dragging, refreshing }, setPull] = useState(REST);
  const progress = Math.min(1, pull / PULL_TRIGGER_PX);

  const isDisabled = useEffectEvent(() => disabled);
  const refresh = useEffectEvent(() => onRefresh());

  useEffect(
    () =>
      watchPull({
        isDisabled: () => isDisabled(),
        refresh: () => refresh(),
        show: setPull,
      }),
    [],
  );

  return (
    <>
      <div
        className={`${styles.ptr} pointer-events-none fixed inset-x-0 z-40 flex justify-center ${
          dragging ? '' : 'transition-[transform,opacity] duration-200'
        }`}
        style={{ transform: `translateY(${pull - 48}px)`, opacity: refreshing ? 1 : progress }}
        aria-hidden="true"
      >
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-blue-600 shadow-lg ring-1 ring-black/5 dark:bg-zinc-800 dark:text-blue-400 dark:ring-white/10">
          <span
            className={`flex ${refreshing ? 'animate-spin' : ''}`}
            style={{ transform: refreshing ? undefined : `rotate(${progress * 270}deg)` }}
          >
            <Icon name="arrows-clockwise" className="h-5 w-5" />
          </span>
        </div>
      </div>
      <span className="sr-only" role="status">
        {refreshing ? t`Wetter wird aktualisiert` : ''}
      </span>
    </>
  );
}
