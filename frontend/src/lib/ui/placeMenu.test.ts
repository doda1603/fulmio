import { describe, expect, it } from 'vitest';
import { placeMenu } from './placeMenu';

const room = { width: 1000, height: 800 };

describe('Menü am Mauszeiger', () => {
	it('öffnet nach rechts unten und wächst von dort', () => {
		expect(placeMenu({ x: 300, y: 200 }, 240, 260, room)).toEqual({ left: 300, top: 200, origin: 'top left' });
	});

	it('weicht am Rand zur anderen Seite aus', () => {
		expect(placeMenu({ x: 900, y: 700 }, 240, 260, room)).toEqual({ left: 660, top: 440, origin: 'bottom right' });
	});

	it('ragt auch in einem niedrigen Fenster nicht hinaus', () => {
		const { left, top } = placeMenu({ x: 100, y: 200 }, 240, 300, { width: 250, height: 320 });
		expect([left, top]).toEqual([8, 12]);
	});
});
