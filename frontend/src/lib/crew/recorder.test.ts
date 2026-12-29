import { describe, expect, it } from 'vitest';
import { createRecorder, loudness, toWav, WAV_RATE } from './recorder';

const RATE = 48_000;
/** Noise or voice of the given length, in chunks as from the microphone */
function* sound(ms: number, level: number) {
	for (let left = Math.round((ms / 1000) * RATE); left > 0; left -= 2048) {
		yield Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i * 0.05) * level * Math.SQRT2);
	}
}

const bytes = (blob: Blob) =>
	new Promise<ArrayBuffer>((done) => {
		const reader = new FileReader();
		reader.onload = () => done(reader.result as ArrayBuffer);
		reader.readAsArrayBuffer(blob);
	});

function run(parts: [ms: number, level: number][]) {
	const recorder = createRecorder(RATE);
	const found: number[] = [];
	for (const [ms, level] of parts) {
		for (const piece of sound(ms, level)) {
			const whole = recorder.feed(piece);
			if (whole) found.push(Math.round((whole.length / RATE) * 1000));
		}
	}
	return found;
}

describe('Aufnahme', () => {
	it('schneidet einen Satz samt kurzem Vorlauf aus der Stille', () => {
		const [length, ...more] = run([[3000, 0.002], [2000, 0.1], [2000, 0.002]]);
		expect(more).toEqual([]);
		expect(length).toBeGreaterThan(3300);
		expect(length).toBeLessThan(3700);
	});

	it('hält eine Denkpause aus und trennt zwei Sätze erst danach', () => {
		expect(run([[1000, 0.002], [1500, 0.1], [700, 0.002], [1500, 0.1], [1500, 0.002]]).length).toBe(1);
		expect(run([[1000, 0.002], [1500, 0.1], [1500, 0.002], [1500, 0.1], [1500, 0.002]]).length).toBe(2);
	});

	it('lässt Knacken und Husten durchgehen', () => {
		expect(run([[1000, 0.002], [60, 0.4], [2000, 0.002]])).toEqual([]);
		expect(run([[1000, 0.002], [150, 0.4], [2000, 0.002]])).toEqual([]);
	});

	it('gewöhnt sich an einen lauten Raum', () => {
		expect(run([[1000, 0.002], [400, 0.006], [30_000, 0.018], [1500, 0.2], [2000, 0.018]]).length).toBeLessThanOrEqual(2);
	});

	it('schickt spätestens nach einer halben Minute, was der Server noch annimmt', () => {
		const lengths = run([[1000, 0.002], [50_000, 0.1], [1500, 0.002]]);
		expect(lengths.length).toBe(2);
		expect(Math.max(...lengths)).toBeLessThan(30_500);
	});
});

describe('toWav', () => {
	it('schreibt 16 kHz mit Kopf, wie ihn das Backend prüft', async () => {
		const samples = Float32Array.from({ length: RATE }, (_, i) => Math.sin((i / RATE) * 2 * Math.PI * 200) * 0.5);
		const blob = toWav(samples, RATE);
		const view = new DataView(await bytes(blob));
		expect(blob.type).toBe('audio/wav');
		expect(view.byteLength).toBe(44 + WAV_RATE * 2);
		expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true), view.getUint32(40, true)]).toEqual([1, 1, 16_000, 16, 32_000]);
		const back = Float32Array.from({ length: WAV_RATE }, (_, i) => view.getInt16(44 + i * 2, true) / 32767);
		expect(loudness(back)).toBeCloseTo(0.5 / Math.SQRT2, 2);
	});

	it('kommt mit 44,1 kHz zurecht und übersteuert nicht', async () => {
		const view = new DataView(await bytes(toWav(new Float32Array(44_100).fill(3), 44_100)));
		expect(Math.abs((view.byteLength - 44) / 2 - WAV_RATE)).toBeLessThanOrEqual(1);
		expect(view.getInt16(1000, true)).toBe(32767);
	});
});
