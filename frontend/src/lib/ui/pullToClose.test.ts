import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closesSheet, pullToClose, speedOf } from './pullToClose';

describe('Sheet nach unten ziehen', () => {
	it('schließt nach einem Drittel des Wegs oder mit Schwung', () => {
		expect(closesSheet(100, 600, 0)).toBe(false);
		expect(closesSheet(220, 600, 0)).toBe(true);
		expect(closesSheet(40, 600, 0.8)).toBe(true);
	});

	it('bleibt, wenn der Finger zuletzt nach oben schnippt', () => {
		expect(closesSheet(400, 600, -0.8)).toBe(false);
	});

	it('misst nur das Ende der Bewegung', () => {
		const samples = [{ y: 0, at: 0 }, { y: 300, at: 100 }, { y: 300, at: 400 }, { y: 301, at: 480 }];
		expect(speedOf(samples, 490)).toBeLessThan(0.05);
		expect(speedOf(samples.slice(0, 2), 100)).toBe(3);
		expect(speedOf(samples, 900)).toBe(0);
	});

	describe('mit dem Finger', () => {
		let phone: boolean;
		let panel: HTMLElement;
		let backdrop: HTMLElement;
		let close: ReturnType<typeof vi.fn<() => void>>;
		let stop: () => void;
		let time = 0;
		const touch = (type: string, y: number, x = 0, target: Element = panel, after = 16) => {
			const event = new Event(type, { bubbles: true, cancelable: true });
			time += after;
			Object.defineProperties(event, { touches: { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }, timeStamp: { value: time } });
			target.dispatchEvent(event);
			return event;
		};
		beforeEach(() => {
			phone = true;
			vi.stubGlobal('matchMedia', () => ({ matches: phone }));
			document.body.innerHTML = '<div id="b"></div><div id="p"><div id="list"><button></button></div><input></div>';
			backdrop = document.getElementById('b')!;
			panel = document.getElementById('p')!;
			Object.defineProperty(panel, 'offsetHeight', { value: 600 });
			for (const node of [panel, backdrop]) node.animate = vi.fn();
			close = vi.fn();
			stop = pullToClose(panel, backdrop, close);
		});
		afterEach(() => {
			stop();
			vi.unstubAllGlobals();
		});

		it('folgt dem Finger und schließt', () => {
			touch('touchstart', 100);
			expect(touch('touchmove', 110).defaultPrevented).toBe(true);
			touch('touchmove', 410, 0, panel, 300);
			expect(panel.style.transform).toBe('translateY(300px)');
			expect(Number(backdrop.style.opacity)).toBe(0.5);
			touch('touchend', 410, 0, panel, 300);
			expect(close).toHaveBeenCalledOnce();
		});

		it('gleitet nach einem kurzen Zug zurück', () => {
			touch('touchstart', 100);
			touch('touchmove', 110);
			touch('touchmove', 170, 0, panel, 300);
			touch('touchend', 170, 0, panel, 300);
			expect(close).not.toHaveBeenCalled();
			expect(panel.style.transform).toBe('');
			expect(panel.animate).toHaveBeenCalledOnce();
		});

		it('lässt eine Liste erst bis an ihren Anfang scrollen', () => {
			const list = document.getElementById('list')!;
			list.scrollTop = 40;
			touch('touchstart', 100, 0, list);
			expect(touch('touchmove', 200, 0, list).defaultPrevented).toBe(false);
			list.scrollTop = 0;
			touch('touchstart', 100, 0, list);
			expect(touch('touchmove', 200, 0, list).defaultPrevented).toBe(true);
		});

		it('überlässt Feldern, seitlichen Wischern und breiten Bildschirmen ihre Geste', () => {
			const moves = (target: Element, x: number) => {
				touch('touchstart', 100, 0, target);
				return touch('touchmove', 130, x, target).defaultPrevented;
			};
			expect(moves(document.querySelector('input')!, 0)).toBe(false);
			expect(moves(panel, 60)).toBe(false);
			phone = false;
			expect(moves(panel, 0)).toBe(false);
		});
	});
});
