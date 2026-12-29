import { afterEach, describe, expect, it, vi } from 'vitest';
import { ownsHorizontalGesture } from './horizontalSwipe';

function mount(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

// jsdom does not know touch-action: pass through the value from data-touch-action
function stubTouchAction() {
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
    const style = original(el);
    const touchAction = el instanceof HTMLElement ? el.dataset.touchAction : undefined;
    return new Proxy(style, {
      get: (target, key) => (key === 'touchAction' ? (touchAction ?? 'auto') : Reflect.get(target, key)),
    });
  });
}

describe('ownsHorizontalGesture', () => {
  it('leaves plain content to the page swipe', () => {
    const root = mount('<section><p id="t">Text</p></section>');
    expect(ownsHorizontalGesture(root.querySelector('#t'), root)).toBe(false);
  });

  it('keeps gestures on form controls and opted-out areas', () => {
    const root = mount('<input id="a" type="range" /><div data-swipe-ignore><span id="b"></span></div>');
    expect(ownsHorizontalGesture(root.querySelector('#a'), root)).toBe(true);
    expect(ownsHorizontalGesture(root.querySelector('#b'), root)).toBe(true);
  });

  it('keeps gestures on elements that drag horizontally themselves', () => {
    stubTouchAction();
    const root = mount(
      '<div data-touch-action="pan-y"><svg><rect id="a" /></svg></div><div data-touch-action="none"><i id="b"></i></div>',
    );
    expect(ownsHorizontalGesture(root.querySelector('#a'), root)).toBe(true);
    expect(ownsHorizontalGesture(root.querySelector('#b'), root)).toBe(true);
  });

  it('does not look above the swipe area', () => {
    stubTouchAction();
    const outer = mount('<div id="area"><p id="t">Text</p></div>');
    outer.dataset.touchAction = 'pan-y';
    const area = outer.querySelector('#area')!;
    expect(ownsHorizontalGesture(area.querySelector('#t'), area)).toBe(false);
  });
});
