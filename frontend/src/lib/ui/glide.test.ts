import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { glide, GLIDE_SCREENS, shareOf, skipOf } from './glide';

describe('Gleiten', () => {
	it('kommt in vielen kleinen Schritten genau an', () => {
		let left = 1000;
		for (let i = 0; i < 20; i++) left -= left * shareOf(i / 20, (i + 1) / 20);
		expect(left).toBe(0);
	});

	it('überspringt nur, was weiter weg ist als gut ein Bildschirm', () => {
		expect(skipOf(500, 800)).toBe(0);
		expect(skipOf(-5000, 800)).toBe(-5000 + 800 * GLIDE_SCREENS);
		expect(skipOf(5000, 800)).toBe(5000 - 800 * GLIDE_SCREENS);
	});

	describe('auf dem Bildschirm', () => {
		let frames: FrameRequestCallback[];
		let still: boolean;
		const node = () => Object.defineProperty(document.createElement('div'), 'clientHeight', { value: 800 });
		const run = (from: number, count = 30) => {
			for (let i = 1; i <= count; i++) for (const next of frames.splice(0)) next(from + i * 16);
		};
		beforeEach(() => {
			frames = [];
			still = false;
			vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => frames.push(next));
			vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
			vi.stubGlobal('matchMedia', () => ({ matches: still }));
		});
		afterEach(() => vi.unstubAllGlobals());

		it('kommt auch an, wenn das Ziel unterwegs verrutscht', () => {
			const box = node();
			let target = 6000;
			const over = vi.fn();
			const begin = performance.now();
			glide(box, () => target - box.scrollTop, over);
			run(begin, 5);
			target += 240;
			run(begin + 80);
			expect(box.scrollTop).toBe(6240);
			expect(over).toHaveBeenCalledOnce();
		});

		it('lässt los, sobald jemand selbst scrollt', () => {
			const box = node();
			const over = vi.fn();
			glide(box, () => 600 - box.scrollTop, over);
			run(performance.now(), 3);
			expect(over).not.toHaveBeenCalled();
			box.dispatchEvent(new Event('wheel'));
			const here = box.scrollTop;
			run(performance.now() + 60);
			expect(over).toHaveBeenCalledOnce();
			expect(box.scrollTop).toBe(here);
			expect(here).toBeLessThan(600);
		});

		it('gibt auf, wenn das Ziel verschwindet', () => {
			const box = node();
			let there = true;
			const over = vi.fn();
			glide(box, () => (there ? 600 - box.scrollTop : null), over);
			run(performance.now(), 2);
			there = false;
			run(performance.now() + 40);
			expect(over).toHaveBeenCalledOnce();
			expect(frames).toEqual([]);
		});

		it('springt, wenn sich nichts bewegen soll', () => {
			still = true;
			const box = node();
			glide(box, () => 6000 - box.scrollTop);
			expect(box.scrollTop).toBe(6000);
			expect(frames).toEqual([]);
		});
	});
});
