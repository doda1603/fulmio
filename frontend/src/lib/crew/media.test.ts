import { beforeEach, describe, expect, it } from 'vitest';
import { get } from '../store';
import { BEST, BEST_WISH, createWish, isAbove, limitsIn, limitsText, readWish, stepLabel, STEPS, tighter } from './media';
import type { CrewServer } from './types';

const low = { voice: 64, camera: 720, screen: 1080, frames: 30 };

describe('Ton und Bild', () => {
	it('nimmt je Teil die niedrigere Grenze, 0 ist keine', () => {
		expect(tighter()).toEqual(BEST);
		expect(tighter(BEST, undefined, BEST)).toEqual(BEST);
		expect(tighter(low, { voice: 0, camera: 360, screen: 1440, frames: 0 })).toEqual({ voice: 64, camera: 360, screen: 1080, frames: 30 });
	});

	it('hält jeden Sprachkanal an seinen Server, zu zweit gilt keine Grenze', () => {
		const servers = [{ id: 's', media: low }, { id: 't' }] as CrewServer[];
		expect(limitsIn(servers, { server_id: 's', media: { ...BEST, voice: 32 } })).toEqual({ ...low, voice: 32 });
		expect(limitsIn(servers, { server_id: 't', media: low })).toEqual(low);
		expect(limitsIn(servers, { server_id: '' })).toEqual(BEST);
		expect(limitsIn(servers, undefined)).toEqual(BEST);
	});

	it('weiß, was über einer Grenze liegt', () => {
		expect(STEPS.camera.map((step) => isAbove(step, 480))).toEqual([true, true, false, false]);
		expect(STEPS.camera.map((step) => isAbove(step, 0))).toEqual([false, false, false, false]);
	});

	it('nennt die Stufen und Grenzen beim Namen', () => {
		expect(STEPS.voice.map((step) => stepLabel('voice', step))).toEqual(['128 kbit/s', '64 kbit/s', '32 kbit/s']);
		expect(STEPS.screen.map((step) => stepLabel('screen', step))).toEqual(['Original', '1440p', '1080p', '720p']);
		expect(limitsText(undefined)).toBe('Keine Obergrenze');
		expect(limitsText(BEST)).toBe('Keine Obergrenze');
		expect(limitsText(low)).toBe('Höchstens Stimme 64 kbit/s, Kamera 720p, Bildschirm 1080p mit 30 Bildern');
		expect(limitsText({ ...BEST, frames: 15 })).toBe('Höchstens Bildschirm mit 15 Bildern');
	});

	describe('auf diesem Gerät', () => {
		beforeEach(() => localStorage.clear());

		it('beginnt mit dem Besten und merkt sich die Wahl je Konto', () => {
			const anna = createWish('anna');
			expect(get(anna)).toEqual(BEST_WISH);
			anna.change({ camera: 480 });
			anna.change({ smooth: true });
			expect(readWish('anna')).toEqual({ ...BEST_WISH, camera: 480, smooth: true });
			expect(readWish('ben')).toEqual(BEST_WISH);
		});

		it('fällt bei Unbekanntem auf das Beste zurück', () => {
			localStorage.setItem('crew_media:anna', '{"voice":7,"camera":"720","screen":720,"smooth":1}');
			expect(readWish('anna')).toEqual({ ...BEST_WISH, screen: 720 });
			localStorage.setItem('crew_media:anna', 'kaputt');
			expect(readWish('anna')).toEqual(BEST_WISH);
		});
	});
});
