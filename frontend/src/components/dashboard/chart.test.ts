import { describe, expect, it } from 'vitest';
import { areaPath, scalePoints, smoothPath } from './chart';

describe('scalePoints', () => {
	it('maps the lowest value to the bottom and the highest to the top', () => {
		const pts = scalePoints([10, 20], 100, 50, 5);
		expect(pts).toEqual([
			{ x: 0, y: 45 },
			{ x: 100, y: 5 }
		]);
	});

	it('puts a flat series in the middle', () => {
		expect(scalePoints([3, 3, 3], 100, 40).map((p) => p.y)).toEqual([20, 20, 20]);
	});

	it('handles empty and single values', () => {
		expect(scalePoints([], 100, 40)).toEqual([]);
		expect(scalePoints([1], 100, 40)).toEqual([{ x: 0, y: 20 }]);
	});
});

describe('smoothPath', () => {
	it('starts at the first point and ends at the last', () => {
		const d = smoothPath([
			{ x: 0, y: 10 },
			{ x: 10, y: 0 },
			{ x: 20, y: 5 }
		]);
		expect(d.startsWith('M0,10')).toBe(true);
		expect(d.endsWith('20,5')).toBe(true);
	});

	it('does not overshoot at a peak', () => {
		// At the peak the tangent is flat, so both control points stay on its height
		const d = smoothPath([
			{ x: 0, y: 10 },
			{ x: 10, y: 0 },
			{ x: 20, y: 10 }
		]);
		const ys = [...d.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
		expect(Math.min(...ys)).toBe(0);
	});

	it('returns nothing without points', () => {
		expect(smoothPath([])).toBe('');
	});
});

describe('areaPath', () => {
	it('closes the line along the bottom', () => {
		const pts = [
			{ x: 0, y: 1 },
			{ x: 10, y: 2 }
		];
		expect(areaPath('M0,1 L10,2', pts, 30)).toBe('M0,1 L10,2 L10,30 L0,30 Z');
	});

	it('needs two points', () => {
		expect(areaPath('M0,1', [{ x: 0, y: 1 }], 30)).toBe('');
	});
});
