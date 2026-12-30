import { describe, expect, it } from 'vitest';
import { daysLeft, expiresAt, goesOn, keepLine, keepSentence, mayKeep, shorterNote } from './keep';

const now = new Date(2026, 11, 28, 12);
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

describe('Aufbewahrung', () => {
	it('rechnet ab dem Tag des Sendens', () => {
		expect(expiresAt({ keep_days: 30 }, daysAgo(18))?.toDateString()).toBe(new Date(2027, 0, 9).toDateString());
		expect(expiresAt({ keep_days: 0 }, daysAgo(18))).toBeNull();
		// A copy of the list from an app that did not know this yet
		expect(expiresAt({}, daysAgo(18))).toBeNull();
		expect(expiresAt(undefined, daysAgo(18))).toBeNull();
	});

	it('lässt schon zu Altem die Zeit bis zum Stichtag, Jüngerem seine eigene', () => {
		const channel = { keep_days: 30, keep_from: daysAgo(-7) };
		expect(daysLeft(expiresAt(channel, daysAgo(400)), now)).toBe('noch 7 Tage');
		expect(daysLeft(expiresAt(channel, daysAgo(10)), now)).toBe('noch 20 Tage');
	});

	it('nennt den letzten Tag nicht als Zahl', () => {
		expect(daysLeft(expiresAt({ keep_days: 30 }, daysAgo(29.5)), now)).toBe('wird bald gelöscht');
		// Due, but the server has not looked yet
		expect(daysLeft(expiresAt({ keep_days: 30 }, daysAgo(31)), now)).toBe('wird bald gelöscht');
		expect(daysLeft(null, now)).toBeNull();
	});

	it('nennt das Jahr nur, wenn es weit weg ist', () => {
		expect(goesOn(expiresAt({ keep_days: 30 }, daysAgo(18)), now)).toBe('Wird am 9. Januar gelöscht.');
		expect(goesOn(expiresAt({ keep_days: 365 }, daysAgo(1)), now)).toBe('Wird am 27. Dezember 2027 gelöscht.');
		expect(goesOn(null, now)).toBeNull();
	});

	it('macht aus der Zeile im Kanal einen Satz', () => {
		expect(keepLine('keep:365')).toBe('hat eingestellt: Bilder, Dateien und Sprachnachrichten werden nach einem Jahr gelöscht');
		expect(keepLine('keep:0')).toBe('hat eingestellt: Bilder, Dateien und Sprachnachrichten bleiben, bis sie jemand löscht');
		expect(keepLine('joined')).toBeNull();
		expect(keepSentence(14)).toBe('Bilder, Dateien und Sprachnachrichten werden nach 14 Tagen gelöscht.');
	});

	it('lässt entscheiden, wer den Kanal verwaltet, zu zweit beide', () => {
		const group = { kind: 'text', manages: true } as const;
		expect([mayKeep(group), mayKeep({ ...group, manages: false }), mayKeep({ ...group, kind: 'direct', manages: false })]).toEqual([true, false, true]);
	});

	it('sagt vorher, was eine kürzere Zeit bedeutet', () => {
		const kept = { count: 20, size: 5e7, older: { 30: { count: 12, size: 34 * 1024 * 1024 }, 90: { count: 1, size: 2048 }, 365: { count: 0, size: 0 } } };
		expect(shorterNote(kept, 30, now)).toBe('12 Bilder und Dateien (34 MB) sind schon älter und verschwinden am 4. Januar. Bis dahin kann jeder noch sichern, was er braucht.');
		expect(shorterNote(kept, 90, now)).toBe('1 Bild oder Datei (2 KB) ist schon älter und verschwindet am 4. Januar. Bis dahin kann jeder noch sichern, was er braucht.');
		expect(shorterNote(kept, 365, now)).toBeNull();
		expect(shorterNote(kept, 0, now)).toBeNull();
	});
});
