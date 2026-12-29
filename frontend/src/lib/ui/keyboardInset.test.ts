import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isKeyboardOpen, keepFieldVisible, keyboardHeightOf, keyboardInsetOf, revealDelta, type ViewportMetrics } from './keyboardInset';

function metrics(partial: Partial<ViewportMetrics>): ViewportMetrics {
	return { layoutHeight: 812, height: 812, offsetTop: 0, scale: 1, ...partial };
}

describe('keyboardInsetOf', () => {
	it('is 0 without a keyboard', () => {
		expect(keyboardInsetOf(metrics({}))).toBe(0);
		expect(isKeyboardOpen(metrics({}))).toBe(false);
	});

	it('is the height of the keyboard while the page has not moved', () => {
		const open = metrics({ height: 476 });
		expect(isKeyboardOpen(open)).toBe(true);
		expect(keyboardInsetOf(open)).toBe(336);
	});

	it('shrinks by what the browser panned the page up', () => {
		// iOS pushes the visible part down to show a focused field at the bottom
		expect(keyboardInsetOf(metrics({ height: 476, offsetTop: 120 }))).toBe(216);
		expect(keyboardInsetOf(metrics({ height: 476, offsetTop: 336 }))).toBe(0);
	});

	it('still counts as open when the pan has used up the whole inset', () => {
		expect(isKeyboardOpen(metrics({ height: 476, offsetTop: 336 }))).toBe(true);
	});

	it('never goes negative when the page bounces past the edge', () => {
		expect(keyboardInsetOf(metrics({ height: 476, offsetTop: 400 }))).toBe(0);
	});

	it('ignores browser bars and scrollbars', () => {
		expect(keyboardInsetOf(metrics({ height: 756 }))).toBe(0);
		expect(keyboardInsetOf(metrics({ layoutHeight: 900, height: 885 }))).toBe(0);
	});

	it('ignores pinch zoom, which shrinks the visual viewport too', () => {
		const zoomed = metrics({ height: 406, offsetTop: 200, scale: 2 });
		expect(isKeyboardOpen(zoomed)).toBe(false);
		expect(keyboardInsetOf(zoomed)).toBe(0);
	});

	it('rounds to whole pixels', () => {
		expect(keyboardInsetOf(metrics({ height: 475.6 }))).toBe(336);
	});
});

describe('keyboardHeightOf', () => {
	it('is the full height, however far the page was panned', () => {
		expect(keyboardHeightOf(metrics({ height: 476 }))).toBe(336);
		expect(keyboardHeightOf(metrics({ height: 476, offsetTop: 336 }))).toBe(336);
	});

	it('is 0 without a keyboard', () => {
		expect(keyboardHeightOf(metrics({}))).toBe(0);
		expect(keyboardHeightOf(metrics({ height: 756 }))).toBe(0);
	});
});

describe('revealDelta', () => {
	it('leaves alone what is inside the band', () => {
		expect(revealDelta(100, 156, 56, 250)).toBe(0);
	});

	it('scrolls down for a row below the band, just far enough', () => {
		expect(revealDelta(300, 356, 56, 250)).toBe(106);
	});

	it('scrolls up for a row above the band', () => {
		expect(revealDelta(-40, 16, 56, 250)).toBe(-96);
	});

	it('keeps the top in view when the row is taller than the band', () => {
		expect(revealDelta(200, 500, 56, 250)).toBe(144);
	});
});

describe('keepFieldVisible', () => {
	let shrink: () => void;
	let sheet: HTMLElement;

	/** A sheet from 100 to `bottom` on the screen, with a field in it at `top`, 40 high. */
	function place(bottom: number, top: number): void {
		const rect = (y1: number, y2: number) => () => ({ top: y1, bottom: y2 }) as DOMRect;
		sheet.getBoundingClientRect = rect(100, bottom);
		for (const field of sheet.children) field.getBoundingClientRect = rect(top, top + 40);
	}

	beforeEach(() => {
		vi.stubGlobal(
			'ResizeObserver',
			class {
				constructor(callback: () => void) {
					shrink = callback;
				}
				observe() {}
				disconnect() {}
			}
		);
		document.body.innerHTML = '<div id="sheet"><input id="text" /><input id="box" type="checkbox" /></div><input id="outside" />';
		sheet = document.getElementById('sheet')!;
		keepFieldVisible(sheet);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		document.body.innerHTML = '';
	});

	it('brings the field back that the keyboard pushed out, with room for a hint', () => {
		document.getElementById('text')!.focus();
		place(300, 450);
		shrink();
		expect(sheet.scrollTop).toBe(450 + 40 + 28 - 300);
	});

	it('leaves a field alone that is still in view', () => {
		document.getElementById('text')!.focus();
		place(300, 180);
		shrink();
		expect(sheet.scrollTop).toBe(0);
	});

	it('follows the focus to a field above, but only while the keyboard is open', () => {
		vi.useFakeTimers();
		sheet.scrollTop = 200;
		place(300, 90);
		document.getElementById('text')!.focus();
		vi.runAllTimers();
		expect(sheet.scrollTop).toBe(200);

		document.getElementById('text')!.blur();
		sheet.setAttribute('data-keyboard', '');
		document.getElementById('text')!.focus();
		vi.runAllTimers();
		expect(sheet.scrollTop).toBe(200 + 90 - 28 - 100);
		vi.useRealTimers();
	});

	it('only follows fields for typing, and only its own', () => {
		place(300, 450);
		document.getElementById('box')!.focus();
		shrink();
		document.getElementById('outside')!.focus();
		shrink();
		expect(sheet.scrollTop).toBe(0);
	});
});
