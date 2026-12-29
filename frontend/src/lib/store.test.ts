import { describe, expect, it, vi } from 'vitest';
import { get, readable, writable } from './store';

describe('writable', () => {
	it('tells the current value at once and every change', () => {
		const store = writable(1);
		const seen: number[] = [];
		const stop = store.subscribe((value) => seen.push(value));
		store.set(2);
		store.update((n) => n + 1);
		store.set(3);
		stop();
		store.set(9);
		expect(seen).toEqual([1, 2, 3]);
		expect(get(store)).toBe(9);
	});

	it('takes an object for changed even if it is the same one', () => {
		const list = [1];
		const store = writable(list);
		const run = vi.fn();
		store.subscribe(run);
		list.push(2);
		store.set(list);
		expect(run).toHaveBeenCalledTimes(2);
	});

	it('finishes telling a value before it tells the one set meanwhile', () => {
		const store = writable(0);
		const seen: string[] = [];
		store.subscribe((value) => {
			seen.push(`a${value}`);
			if (value === 1) store.set(2);
		});
		store.subscribe((value) => seen.push(`b${value}`));
		store.set(1);
		expect(seen).toEqual(['a0', 'b0', 'a1', 'b1', 'a2', 'b2']);
	});

	it('leaves out nobody when a subscriber stops while a value is told', () => {
		const store = writable(0);
		const second = vi.fn();
		const stop = store.subscribe((value) => {
			if (value) stop();
		});
		store.subscribe(second);
		store.set(1);
		expect(second).toHaveBeenLastCalledWith(1);
	});
});

describe('readable', () => {
	it('watches only while somebody listens', () => {
		const end = vi.fn();
		const start = vi.fn((set: (value: string) => void) => {
			set('on');
			return end;
		});
		const store = readable('off', start);
		expect(start).not.toHaveBeenCalled();

		const first = store.subscribe(() => {});
		const second = store.subscribe(() => {});
		expect(start).toHaveBeenCalledTimes(1);
		expect(get(store)).toBe('on');
		first();
		expect(end).not.toHaveBeenCalled();
		second();
		expect(end).toHaveBeenCalledTimes(1);
	});
});
