import { describe, expect, it } from 'vitest';
import { beganAt, callDetails, callIn, callSummary, callWords, isMissedCall, lasted, runningTime } from './calls';
import { message } from './testData';
import type { CallLine } from './types';

const at = (hours: number, minutes: number) => new Date(2026, 11, 30, hours, minutes).toISOString();
const people = (...names: string[]) => names.map((name) => ({ user_id: name.toLowerCase(), username: name }));
const call = (part: Partial<CallLine> = {}): CallLine => ({ started_at: at(14, 2), ended_at: at(14, 47), seconds: 2700, answered: true, people: people('Anna', 'Ben'), count: 2, ...part });

describe('Laufende Dauer', () => {
	it('zählt Sekunden, Minuten und Stunden', () => {
		expect([-5, 0, 999, 7000, 59_999, 60_000, 754_000, 3_723_000, 36_000_000].map(runningTime)).toEqual(['0:00', '0:00', '0:00', '0:07', '0:59', '1:00', '12:34', '1:02:03', '10:00:00']);
	});

	it('springt nicht, wenn eine Antwort länger gebraucht hat', () => {
		const now = 1_000_000;
		expect(beganAt(undefined, 5000, now)).toBe(995_000);
		// Measured 5 s ago, arrived only now
		expect(beganAt(995_000, 5000, now + 5000)).toBe(995_000);
		// The first answer was the slow one
		expect(beganAt(995_000, 8000, now)).toBe(992_000);
	});

	it('beginnt neu, wenn es ein anderes Gespräch ist', () => {
		expect(beganAt(1000, 2000, 500_000)).toBe(498_000);
	});
});

describe('Was von einem Gespräch bleibt', () => {
	it('nennt die Dauer in Worten', () => {
		expect([0, 1, 59, 60, 119, 3599, 3600, 3900, 7260].map(lasted)).toEqual(['1 Sek.', '1 Sek.', '59 Sek.', '1 Min.', '1 Min.', '59 Min.', '1 Std.', '1 Std. 5 Min.', '2 Std. 1 Min.']);
	});

	it('unterscheidet zu zweit, wer angerufen hat', () => {
		expect(callWords(call(), true, true)).toEqual({ title: 'Anruf', note: '45 Min.', missed: false });
		expect(callWords(call({ answered: false, seconds: 25 }), true, true)).toEqual({ title: 'Anruf', note: 'Nicht angenommen', missed: false });
		expect(callWords(call({ answered: false, seconds: 25 }), false, true)).toEqual({ title: 'Verpasster Anruf', note: '', missed: true });
	});

	it('nennt im Kanal nur verpasst, wo jemand umsonst gewartet hat', () => {
		expect(callSummary(call(), false, false)).toBe('Gespräch · 45 Min.');
		expect(callSummary(call({ answered: false, seconds: 180 }), false, false)).toBe('Verpasstes Gespräch · 3 Min.');
		expect(callSummary(call({ answered: false, seconds: 180 }), true, false)).toBe('Gespräch · 3 Min.');
	});

	it('sagt, wer dabei war und von wann bis wann', () => {
		expect(callDetails(call(), 'ben')).toBe('14:02–14:47 · Anna und du');
		expect(callDetails(call({ people: people('Anna', 'Ben', 'Eva'), count: 9, ended_at: at(14, 2) }), 'tom')).toBe('14:02 · Anna, Ben, Eva und 6 weitere');
		expect(callDetails(call({ people: people('Anna', 'Ben', 'Eva') , count: 4 }), 'anna')).toBe('14:02–14:47 · Ben, Eva, du und 1 weitere');
		const alone = call({ answered: false, people: people('Anna'), count: 1 });
		expect(callDetails(alone, 'ben')).toBe('14:02–14:47 · Anna war allein hier');
		expect(callDetails(alone, 'anna')).toBe('14:02–14:47 · Du warst allein hier');
		// All accounts are gone
		expect(callDetails(call({ people: [], count: 0 }), 'ben')).toBe('14:02–14:47');
	});

	it('glaubt nur dem System, dass es ein Gespräch war', () => {
		expect(callIn(message(1, { author_kind: 'system', body: 'call', call: call() }))).toBeDefined();
		expect(callIn(message(1, { call: call() }))).toBeUndefined();
		expect(isMissedCall(message(1, { author_kind: 'system', body: 'call:missed' }))).toBe(true);
		expect(isMissedCall(message(1, { body: 'call:missed' }))).toBe(false);
	});
});
