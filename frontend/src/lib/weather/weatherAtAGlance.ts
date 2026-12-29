// Jump to a section of the weather page that may still be collapsed

import { roomOnTop } from '../ui/roomOnTop';

/** Space above the target: the fixed navigation and a bit of air */
export const SCROLL_OFFSET_PX = 96;

/**
 * Fired on `window` before scrolling. A collapsed section with a matching `sectionId`
 * opens itself and calls `preventDefault()`, so the scroll waits for the new layout.
 */
export const WEATHER_OPEN_SECTION_EVENT = 'weather:open-section';

export interface WeatherOpenSectionDetail {
  sectionId: string;
}

function scrollToElement(sectionId: string): void {
  const el = document.getElementById(sectionId);
  if (!el) return;
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const top = el.getBoundingClientRect().top + window.scrollY - SCROLL_OFFSET_PX - roomOnTop();
  window.scrollTo({ top: Math.max(0, top), behavior: calm ? 'auto' : 'smooth' });
}

export function scrollToWeatherSection(sectionId: string): void {
  const openEvent = new CustomEvent<WeatherOpenSectionDetail>(WEATHER_OPEN_SECTION_EVENT, {
    detail: { sectionId },
    cancelable: true,
  });
  const sectionOpened = !window.dispatchEvent(openEvent);
  if (!sectionOpened) {
    scrollToElement(sectionId);
    return;
  }
  // Give the browser time to lay out the opened content.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => scrollToElement(sectionId));
  });
}
