import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  entryProgress,
  glide,
  ListTravel,
  planTravel,
  travelAt,
  travelDuration,
  type TravelMeasure,
} from './listTravel';

// iPhone, seven more days of 72 px each and 8 px spacing
const FULL = 560;
const phone: TravelMeasure = {
  full: FULL,
  shown: 0,
  listEdge: 340,
  buttonTop: 400,
  buttonBottom: 448,
  viewTop: 96,
  viewBottom: 640,
  scrollY: 900,
  maxScroll: 6000,
};
const steps = Array.from({ length: 121 }, (_, i) => i / 120);

/** Top edge of the button on screen at this state */
function buttonAt(m: TravelMeasure, at: { shown: number; scrollY: number }): number {
  return m.buttonTop + (at.shown - m.shown) - (at.scrollY - m.scrollY);
}

describe('planTravel', () => {
  it('fährt beim Ausklappen nach unten, höchstens bis der erste neue Tag oben steht', () => {
    const travel = planTravel(true, phone);
    expect(travel.shownTo).toBe(FULL);
    expect(travel.scrollTo - travel.scrollFrom).toBe(phone.listEdge - phone.viewTop);
  });

  it('fährt nur so weit wie nötig, wenn alles in den Bildschirm passt', () => {
    const tall = { ...phone, viewBottom: 1200 };
    expect(planTravel(true, tall).scrollTo).toBe(phone.scrollY);
    const some = { ...phone, viewBottom: 900 };
    const travel = planTravel(true, some);
    expect(buttonAt(some, { shown: travel.shownTo, scrollY: travel.scrollTo }) + 48).toBe(some.viewBottom);
  });

  it('hält beim Einklappen den Knopf unter dem Finger', () => {
    const open = { ...phone, shown: FULL, buttonTop: 560, buttonBottom: 608, scrollY: 1400 };
    const travel = planTravel(false, open);
    expect(travel.scrollTo).toBe(open.scrollY - FULL);
    for (const t of steps) expect(buttonAt(open, travelAt(travel, t))).toBeCloseTo(560, 6);
  });

  it('holt beim Einklappen wieder Tage ins Bild, wenn der Knopf weit oben stand', () => {
    const open = { ...phone, shown: FULL, buttonTop: 120, buttonBottom: 168, scrollY: 1800 };
    const travel = planTravel(false, open);
    const end = buttonAt(open, { shown: 0, scrollY: travel.scrollTo });
    expect(end).toBeGreaterThan(phone.viewTop + 250);
    expect(end + 48).toBeLessThanOrEqual(phone.viewBottom);
  });

  it('bleibt in den Grenzen der Seite', () => {
    const top = planTravel(false, { ...phone, shown: FULL, scrollY: 200 });
    expect(top.scrollTo).toBe(0);
    const bottom = planTravel(true, { ...phone, full: 100, scrollY: 900, maxScroll: 900, viewBottom: 460 });
    expect(bottom.scrollTo).toBeLessThanOrEqual(1000);
  });

  it('kehrt mitten in der Fahrt um', () => {
    const half = { ...phone, shown: 300, buttonTop: 500, buttonBottom: 548, scrollY: 1100 };
    const back = planTravel(false, half);
    expect(back).toMatchObject({ shownFrom: 300, shownTo: 0, scrollTo: 800 });
  });
});

describe('travelAt', () => {
  it('scrollt auf ganze Pixel und gleicht die Rundung in der Höhe aus', () => {
    const travel = planTravel(true, { ...phone, viewBottom: 800, scrollY: 900.4 });
    let last = -Infinity;
    for (const t of steps) {
      const at = travelAt(travel, t);
      expect(Number.isInteger(at.scrollY)).toBe(true);
      // The button moves evenly, without jerking back
      const button = buttonAt(phone, at);
      expect(button).toBeGreaterThanOrEqual(last - 1e-6);
      last = button;
    }
    expect(travelAt(travel, 1)).toEqual({ shown: FULL, scrollY: travel.scrollTo });
  });

  it('fährt sanft an und rollt aus', () => {
    expect(glide(0)).toBe(0);
    expect(glide(1)).toBe(1);
    expect(glide(0.5)).toBeCloseTo(0.5, 10);
    expect(glide(0.1)).toBeLessThan(0.01);
    expect(glide(0.9)).toBeGreaterThan(0.99);
  });

  it('nimmt sich Zeit, aber nicht beliebig viel', () => {
    expect(travelDuration(FULL)).toBeGreaterThan(1400);
    expect(travelDuration(-FULL)).toBe(travelDuration(FULL));
    expect(travelDuration(5000)).toBe(2200);
  });
});

describe('entryProgress', () => {
  it('zeigt einen Eintrag, während er frei wird, und am Ende jeden ganz', () => {
    expect(entryProgress(80, 88, 72)).toBe(0);
    expect(entryProgress(124, 88, 72)).toBeCloseTo(0.5, 10);
    expect(entryProgress(FULL, FULL - 72, 72)).toBe(1);
    // An expanded day is tall but fades in just as fast
    expect(entryProgress(200, 100, 900)).toBe(1);
  });
});

describe('ListTravel', () => {
  let frames: FrameRequestCallback[] = [];
  let scrollY = 0;

  function run(until: number) {
    for (let now = 0; now <= until; now += 16) {
      const due = frames;
      frames = [];
      for (const cb of due) cb(now);
    }
  }

  function setup() {
    document.body.innerHTML =
      '<ul><li><button>1</button></li><li data-more><button>8</button></li></ul><button id="more"></button>';
    const list = document.querySelector('ul')!;
    const [first] = list.querySelectorAll('button');
    const more = document.querySelector<HTMLElement>('#more')!;
    const box = (top: number, bottom: number) => () => ({ top, bottom, height: bottom - top }) as DOMRect;
    list.getBoundingClientRect = box(100, 740);
    first.getBoundingClientRect = box(100, 180);
    more.getBoundingClientRect = box(600, 648);
    const render = vi.fn();
    return { list, more, render, travel: new ListTravel() };
  }

  beforeEach(() => {
    frames = [];
    scrollY = 1000;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.spyOn(window, 'scrollTo').mockImplementation(((o: ScrollToOptions) => (scrollY = o.top ?? 0)) as never);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(5000);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('nimmt die weiteren Tage erst am Ende des Einklappens heraus und räumt auf', () => {
    const { list, more, render, travel } = setup();
    travel.run(list, more, false, render);
    run(300);
    expect(render).not.toHaveBeenCalled();
    expect(list.style.marginBottom).not.toBe('');
    run(4000);
    expect(render).toHaveBeenCalledExactlyOnceWith(false);
    expect(list.style.marginBottom).toBe('');
    expect(list.style.clipPath).toBe('');
    expect(scrollY).toBe(1000 - 560);
  });

  it('ist beim Einklappen sofort fertig, wenn jemand selbst scrollt', () => {
    const { list, more, render, travel } = setup();
    travel.run(list, more, false, render);
    run(300);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(render).toHaveBeenCalledExactlyOnceWith(false);
    expect(scrollY).toBeCloseTo(1000 - 560, 0);
    expect(frames).toHaveLength(0);
  });

  it('klappt ohne Mitfahren weiter aus, wenn jemand selbst scrollt', () => {
    const { list, more, render, travel } = setup();
    travel.run(list, more, true, render);
    expect(render).toHaveBeenCalledExactlyOnceWith(true);
    run(300);
    window.dispatchEvent(new Event('wheel'));
    scrollY = 1234;
    run(4000);
    expect(scrollY).toBe(1234);
    expect(list.style.marginBottom).toBe('');
  });

  it('springt ohne Animation ans Ziel, wenn weniger Bewegung gewünscht ist', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { list, more, render, travel } = setup();
    travel.run(list, more, false, render);
    expect(render).toHaveBeenCalledExactlyOnceWith(false);
    expect(scrollY).toBe(1000 - 560);
    expect(frames).toHaveLength(0);
  });
});
