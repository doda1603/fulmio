import { describe, expect, it } from 'vitest';
import type { CallPerson } from './call';
import { allOf, mainTile, RATIO, showsPictures, tilesOf, tileWidth } from './tiles';

const stream = {} as MediaStream;
const person = (id: string, part: { me?: boolean; camera?: boolean; screen?: boolean } = {}): CallPerson => ({
	id, user_id: id, username: id, muted: false, me: !!part.me, speaking: false, link: 'on', views: { camera: part.camera ? stream : null, screen: part.screen ? stream : null }, quality: null, history: []
});

describe('Bühne', () => {
	it('stellt geteilte Bildschirme nach vorn, den eigenen nicht', () => {
		const people = [person('ich', { me: true, screen: true }), person('ben', { camera: true }), person('eva', { screen: true })];
		expect(showsPictures(people)).toBe(true);
		expect(tilesOf(people).map((t) => t.key)).toEqual(['eva screen', 'ich camera', 'ben camera', 'eva camera']);
		expect(showsPictures([person('ich', { me: true }), person('ben')])).toBe(false);
	});

	it('zeigt einen Bildschirm von selbst groß, bis jemand etwas anderes wählt', () => {
		const tiles = tilesOf([person('ich', { me: true }), person('ben', { camera: true }), person('eva', { screen: true })]);
		expect(mainTile(tiles, null)?.key).toBe('eva screen');
		expect(mainTile(tiles, 'ben camera')?.key).toBe('ben camera');
		expect(mainTile(tiles, allOf(tiles))).toBeUndefined();
		// The next screen is a new matter, and so is a choice that is gone
		const next = tilesOf([person('ich', { me: true }), person('ben', { screen: true })]);
		expect(mainTile(next, allOf(tiles))?.key).toBe('ben screen');
		expect(mainTile(next, 'eva screen')?.key).toBe('ben screen');
		expect(mainTile(tilesOf([person('ich', { me: true, camera: true })]), null)).toBeUndefined();
	});

	it('nutzt den Platz aus, ohne überzulaufen', () => {
		for (const [width, height] of [[358, 380], [900, 340], [1200, 700], [320, 160]])
			for (let count = 1; count <= 8; count++) {
				const w = tileWidth(count, width, height, 8);
				const columns = Math.floor((width + 8) / (w + 8));
				const rows = Math.ceil(count / columns);
				expect(rows * (w / RATIO) + (rows - 1) * 8).toBeLessThanOrEqual(height + 0.01);
				expect(w).toBeGreaterThan(50);
			}
		expect(tileWidth(2, 900, 340, 8)).toBe(446);
		expect(tileWidth(2, 358, 420, 8)).toBe(358);
		expect(tileWidth(3, 0, 0, 8)).toBe(0);
	});
});
