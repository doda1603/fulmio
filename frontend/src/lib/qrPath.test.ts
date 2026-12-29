import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';
import { QR_QUIET, qrPath } from './qrPath';

const LINK = 'https://superapp-io32.onrender.com/shopping-list/join/0123456789abcdef';

/** Paints the path again, module by module */
function painted({ path, size }: ReturnType<typeof qrPath>): boolean[][] {
	const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
	for (const [, x, y, width] of path.matchAll(/M(\d+),(\d+)h(\d+)v1h-\3z/g)) for (let i = 0; i < +width; i++) grid[+y][+x + i] = true;
	return grid;
}

describe('qrPath', () => {
	it('malt genau die dunklen Felder und lässt rundherum Platz', () => {
		const code = qrPath(LINK);
		const { data } = encode(LINK, { ecc: 'M', border: 0 });
		const grid = painted(code);
		expect(code.size).toBe(data.length + 2 * QR_QUIET);
		expect(grid.slice(QR_QUIET, -QR_QUIET).map((row) => row.slice(QR_QUIET, -QR_QUIET))).toEqual(data);
		expect(grid.slice(0, QR_QUIET).flat().some(Boolean) || grid.some((row) => row.slice(0, QR_QUIET).some(Boolean))).toBe(false);
	});

	it('hat die drei Ecken, an denen eine Kamera den Code erkennt', () => {
		const code = qrPath(LINK);
		const grid = painted(code);
		const last = code.size - QR_QUIET - 7;
		for (const [x, y] of [[QR_QUIET, QR_QUIET], [last, QR_QUIET], [QR_QUIET, last]]) expect(grid[y].slice(x, x + 7)).toEqual(Array(7).fill(true));
	});
});
