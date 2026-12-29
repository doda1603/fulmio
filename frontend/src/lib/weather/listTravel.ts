// Traveling along when expanding and collapsing the daily list: the further days open slowly, and the
// page moves down with them, the same way back when collapsing. Height and scroll position
// come from one calculation, otherwise the button jitters, because browsers only scroll by whole pixels.

import { roomOnTop } from '../ui/roomOnTop';
import { SCROLL_OFFSET_PX } from './weatherAtAGlance';

/** Room between the button and the bottom navigation */
const BOTTOM_GAP_PX = 16;
/** After collapsing, the button is never higher than this (share of the visible area), with days visible above it */
const HOME_SHARE = 0.55;
/** An entry fades in over this height, even if it is much taller (expanded) */
const FADE_PX = 90;
/** Space for the shadow of the last row */
const SHADOW_PX = 24;

/** Measured in px, everything except `scrollY` and `maxScroll` from the top edge of the screen */
export interface TravelMeasure {
  /** Height of all further days and how much of it is currently visible */
  full: number;
  shown: number;
  /** The further days begin here */
  listEdge: number;
  buttonTop: number;
  buttonBottom: number;
  /** Visible area between the navigation bars */
  viewTop: number;
  viewBottom: number;
  scrollY: number;
  maxScroll: number;
}

export interface Travel {
  shownFrom: number;
  shownTo: number;
  scrollFrom: number;
  scrollTo: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Expanding: down until the button is visible below the last day, but never past
 * the first new day. Collapsing: the button stays under the finger, the page travels back over the
 * disappearing days; if it was far up, it moves down until days are visible again.
 */
export function planTravel(expand: boolean, m: TravelMeasure): Travel {
  const shownTo = expand ? m.full : 0;
  const grow = shownTo - m.shown;
  let by: number;
  if (expand) {
    const toEnd = m.buttonBottom + grow - m.viewBottom;
    by = clamp(toEnd, 0, Math.max(0, m.listEdge - m.viewTop));
  } else {
    const lowest = m.viewBottom - (m.buttonBottom - m.buttonTop);
    const highest = Math.min(lowest, m.viewTop + (m.viewBottom - m.viewTop) * HOME_SHARE);
    by = grow + m.buttonTop - clamp(m.buttonTop, highest, lowest);
  }
  const limit = Math.max(0, Math.floor(m.maxScroll + grow));
  return {
    shownFrom: m.shown,
    shownTo,
    // Whole pixels at both ends, otherwise the button jerks back when starting
    scrollFrom: Math.round(m.scrollY),
    scrollTo: clamp(Math.round(m.scrollY + by), 0, limit),
  };
}

/** Start gently and ease out, without a jolt at either end */
export function glide(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (6 * x - 15) + 10);
}

/** Deliberately calm: seven more days on the phone take about 1.6 seconds */
export function travelDuration(distance: number): number {
  return Math.min(2200, 800 + Math.abs(distance) * 1.4);
}

/** State of the travel. The height compensates for what is rounded to whole pixels when scrolling. */
export function travelAt(travel: Travel, t: number): { shown: number; scrollY: number } {
  const p = glide(t);
  const exact = travel.scrollFrom + (travel.scrollTo - travel.scrollFrom) * p;
  const scrollY = Math.round(exact);
  const shown = travel.shownFrom + (travel.shownTo - travel.shownFrom) * p;
  return { shown: Math.max(0, shown + scrollY - exact), scrollY };
}

/** How far an entry has already appeared (0–1), `top` counts from the start of the further days */
export function entryProgress(shown: number, top: number, height: number): number {
  return clamp((shown - top) / Math.max(1, Math.min(height, FADE_PX)), 0, 1);
}

interface Entry {
  node: HTMLElement;
  top: number;
  height: number;
  progress: number;
}

/** Manages a list whose further entries are `li[data-more]`. */
export class ListTravel {
  /** px currently visible; null: the list is at rest */
  private shown: number | null = null;
  private frame = 0;
  private release: (() => void) | null = null;

  /** `render` puts the further entries into the DOM or takes them out immediately (`flushSync`) */
  run(list: HTMLElement, button: HTMLElement, expand: boolean, render: (all: boolean) => void): void {
    this.halt();
    const root = document.documentElement;
    // Otherwise the browser would additionally compensate for the growing list itself
    root.style.setProperty('overflow-anchor', 'none');

    const buttonBox = button.getBoundingClientRect();
    const maxScroll = root.scrollHeight - window.innerHeight;
    if (expand) render(true);

    const listBox = list.getBoundingClientRect();
    let listEdge = listBox.top;
    for (const node of list.querySelectorAll(':scope > li:not([data-more]) > *')) {
      listEdge = Math.max(listEdge, node.getBoundingClientRect().bottom);
    }
    const full = Math.max(0, listBox.bottom - listEdge);
    const kept = listEdge - listBox.top;
    // offsetTop, because running entries are already shifted
    const entries: Entry[] = Array.from(
      list.querySelectorAll<HTMLElement>(':scope > li[data-more] > *'),
      (node) => ({
        node,
        top: node.offsetTop - list.offsetTop - kept,
        height: node.offsetHeight,
        progress: -1,
      }),
    );

    const shown = Math.min(full, this.shown ?? (expand ? 0 : full));
    const bottomNav = document.querySelector('[data-bottom-nav]')?.getBoundingClientRect();
    const travel = planTravel(expand, {
      full,
      shown,
      listEdge,
      buttonTop: buttonBox.top,
      buttonBottom: buttonBox.bottom,
      viewTop: SCROLL_OFFSET_PX + roomOnTop(),
      viewBottom: (bottomNav?.height ? bottomNav.top : window.innerHeight) - BOTTOM_GAP_PX,
      scrollY: window.scrollY,
      maxScroll,
    });

    let follow = true;

    const show = (px: number) => {
      this.shown = px;
      const hidden = Math.max(0, full - px);
      const spill = SHADOW_PX * clamp(1 - hidden / FADE_PX, 0, 1);
      list.style.marginBottom = `${-hidden}px`;
      // Rounded at the bottom like the cards, so that the next one opens instead of emerging from behind an edge
      list.style.clipPath = `inset(-2rem 0 ${hidden - spill}px round 0 0 1.5rem 1.5rem)`;
      for (const entry of entries) {
        const p = entryProgress(px, entry.top, entry.height);
        if (p === entry.progress) continue;
        entry.progress = p;
        entry.node.style.opacity = p < 1 ? String(p) : '';
        entry.node.style.transform =
          p < 1 ? `translateY(${((p - 1) * 18).toFixed(2)}px) scale(${(0.97 + 0.03 * p).toFixed(4)})` : '';
      }
    };
    const scrollTo = (top: number) => window.scrollTo({ top, behavior: 'instant' });

    const finish = () => {
      this.halt();
      this.shown = null;
      if (!expand) render(false);
      list.style.marginBottom = '';
      list.style.clipPath = '';
      for (const { node } of entries) {
        node.style.opacity = '';
        node.style.transform = '';
      }
    };

    // Whoever scrolls takes the lead: expanding continues without traveling along. When collapsing it would pull
    // the content away under the finger, so it then finishes immediately and the button stays put.
    const takeOver = (event: Event) => {
      const onButton = event.target instanceof Node && button.contains(event.target);
      const press = event instanceof KeyboardEvent ? /^(Enter| )$/.test(event.key) : event.type === 'pointerdown';
      // A new tap on the button reverses instead of aborting
      if (!follow || (onButton && press)) return;
      follow = false;
      if (expand) return;
      const rest = this.shown ?? 0;
      const top = window.scrollY - rest;
      finish();
      scrollTo(Math.max(0, top));
    };
    const events = ['pointerdown', 'wheel', 'keydown'] as const;
    for (const type of events) window.addEventListener(type, takeOver, { passive: true, capture: true });
    this.release = () => {
      for (const type of events) window.removeEventListener(type, takeOver, { capture: true });
      root.style.removeProperty('overflow-anchor');
    };

    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = calm ? 0 : travelDuration(travel.shownTo - travel.shownFrom);
    let start: number | null = null;
    const step = (now: number) => {
      this.frame = 0;
      start ??= now;
      const t = duration > 0 ? (now - start) / duration : 1;
      const at = travelAt(travel, t);
      show(at.shown);
      if (follow) scrollTo(at.scrollY);
      if (t < 1) this.frame = requestAnimationFrame(step);
      else finish();
    };
    if (duration > 0) {
      // Still before the next frame, otherwise the whole list flashes up
      show(shown);
      this.frame = requestAnimationFrame(step);
    } else {
      step(0);
    }
  }

  /** When leaving the page */
  stop(): void {
    this.halt();
    this.shown = null;
  }

  private halt(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.release?.();
    this.release = null;
  }
}
