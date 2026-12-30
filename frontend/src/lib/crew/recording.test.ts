import { describe, expect, it } from 'vitest';
import { recordingName } from './attached';
import { barsOf, isRecording, lengthLabel, levelsOf, liveBar, placeLabel, recordingFormat, waveOf as soundOf, wavePath } from './recording';

const waveOf = (levels: readonly number[]) => soundOf(levels).wave;

describe('Sprachnachrichten', () => {
	it('zeigt den Verlauf in 64 Balken, egal wie lang sie ist', () => {
		for (const count of [1, 7, 63, 64, 65, 1000, 7500]) expect(waveOf(Array.from({ length: count }, (_, i) => (i % 9) / 40))).toMatch(/^[0-9a-f]{64}$/);
		expect(waveOf([])).toBe('0'.repeat(64));
	});

	it('richtet sich nach der lautesten Stelle, macht aus Stille aber kein Gebirge', () => {
		const half = waveOf([...Array(500).fill(0.02), ...Array(500).fill(0.08)]);
		expect(half.slice(32)).toBe('f'.repeat(32));
		expect(parseInt(half[0], 16)).toBeGreaterThan(3);
		expect(parseInt(half[0], 16)).toBeLessThan(9);
		// A room without anybody in it
		expect(Math.max(...barsOf(waveOf(Array(300).fill(0.001))))).toBeLessThan(0.2);
	});

	it('behält die Reihenfolge, auch wenn es weniger Werte als Balken sind', () => {
		const bars = barsOf(waveOf([0, 0.05, 0.1]));
		expect([...bars].sort((a, b) => a - b)).toEqual(bars);
	});

	it('kennt beim Weitersprechen, wie laut es vorher war', () => {
		const before = [...Array<number>(100).fill(0.2), ...Array<number>(100).fill(0.05)];
		const levels = levelsOf({ ...soundOf(before), length_ms: 16_000 }, 80);
		expect(levels).toHaveLength(200);
		expect(levels[10]).toBeCloseTo(0.2, 2);
		expect(levels[190]).toBeCloseTo(0.05, 1);
		// Somebody goes on quietly: what was there stays loud next to it
		const bars = barsOf(waveOf([...levels, ...Array<number>(200).fill(0.05)]));
		expect(bars[2]).toBe(1);
		expect(bars[60]).toBeCloseTo(bars[24], 1);
		// Kept by an app that did not write down how loud it was
		expect(Math.max(...levelsOf({ wave: 'f'.repeat(64), length_ms: 800 }, 80))).toBeCloseTo(0.1);
		expect(levelsOf({ wave: '', length_ms: 800 }, 80)).toEqual(Array(10).fill(0));
	});

	it('zeigt laute Stellen beim Aufnehmen nie höher als das Bild', () => {
		expect([liveBar(0), liveBar(0.16), liveBar(1)]).toEqual([0, 1, 1]);
	});

	it('zeichnet jeden Balken um die Mitte und aus Stille einen Punkt', () => {
		expect(wavePath([1, 0])).toBe('M0.5 0.000V1.001M1.5 0.500V0.501');
	});

	it('nennt Längen wie der Server in der Meldung', () => {
		// The same cases as in crew_recording_test.go
		expect([300, 1000, 1600, 42_000, 59_700, 65_000, 600_000].map(lengthLabel)).toEqual(['0:01', '0:01', '0:02', '0:42', '1:00', '1:05', '10:00']);
		expect([0, 999, 1000, 61_900, -5].map(placeLabel)).toEqual(['0:00', '0:00', '0:01', '1:01', '0:00']);
	});

	it('nimmt AAC, wo es geht, und nie MP4 mit Opus vor WebM', () => {
		const some = (...known: string[]) => recordingFormat((type) => known.includes(type));
		expect(some('audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus')).toBe('audio/mp4;codecs=mp4a.40.2');
		expect(some('audio/mp4', 'audio/webm', 'audio/webm;codecs=opus')).toBe('audio/webm;codecs=opus');
		expect(some('audio/mp4')).toBe('audio/mp4');
		expect(some()).toBeUndefined();
	});

	it('gibt ihr einen Namen, unter dem man sie wiederfindet', () => {
		const at = new Date(2026, 11, 3, 9, 5);
		expect(recordingName('audio/mp4;codecs=mp4a.40.2', at)).toBe('Sprachnachricht 2026-12-03 09.05.m4a');
		expect(recordingName('audio/webm;codecs=opus', at)).toBe('Sprachnachricht 2026-12-03 09.05.webm');
	});

	it('erkennt sie an der Länge', () => {
		expect([isRecording({ length_ms: 5 }), isRecording({}), isRecording({ length_ms: 0 })]).toEqual([true, false, false]);
	});
});
