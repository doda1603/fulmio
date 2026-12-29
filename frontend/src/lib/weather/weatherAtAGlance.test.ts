import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scrollToWeatherSection, WEATHER_OPEN_SECTION_EVENT } from './weatherAtAGlance';

describe('scrollToWeatherSection', () => {
  beforeEach(() => {
    document.body.innerHTML = '<section id="section-ensemble"></section>';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.spyOn(document.getElementById('section-ensemble')!, 'getBoundingClientRect').mockReturnValue({
      top: 400,
    } as DOMRect);
    Object.defineProperty(window, 'scrollY', { value: 200, configurable: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('springt zum Abschnitt und lässt oben Platz für die Navigation', () => {
    scrollToWeatherSection('section-ensemble');
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 504, behavior: 'smooth' });
  });

  it('tut nichts ohne Ziel', () => {
    scrollToWeatherSection('section-missing');
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it('wartet mit dem Sprung, wenn der Abschnitt sich erst öffnet', () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    const open = (e: Event) => e.preventDefault();
    window.addEventListener(WEATHER_OPEN_SECTION_EVENT, open);
    scrollToWeatherSection('section-ensemble');
    window.removeEventListener(WEATHER_OPEN_SECTION_EVENT, open);
    expect(window.scrollTo).not.toHaveBeenCalled();
    while (frames.length) frames.shift()!(0);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
  });
});
