import { describe, expect, it } from 'vitest';
import { DATEI_KOPF, parseDatenText, serialize, stamp } from './datenFile';

describe('daten.js', () => {
	it('round-trips through the file format of the standalone app', () => {
		const d = { app: 'Finanzplan', geaendert: '2026-12-15T20:48:28.391Z', szenarien: [{ name: 'Basis; mit Semikolon' }] };
		const text = serialize(d);
		expect(text.startsWith(DATEI_KOPF + 'window.FINANZPLAN_DATEN = {')).toBe(true);
		expect(text.endsWith(';\n')).toBe(true);
		expect(parseDatenText(text)).toEqual(d);
	});

	it('also reads plain JSON and an emptied file', () => {
		expect(parseDatenText('  {"a":1} ')).toEqual({ a: 1 });
		expect(parseDatenText('null')).toBeNull();
		expect(parseDatenText(DATEI_KOPF + 'window.FINANZPLAN_DATEN = null;\n')).toBeNull();
	});

	it('explains a file that is not a Finanzplan', () => {
		expect(() => parseDatenText('const x = 1;')).toThrow('In der Datei wurden keine Finanzplan-Daten gefunden.');
	});

	it('orders by the last change, unknown counts as oldest', () => {
		expect(stamp({ geaendert: '2026-12-15T20:48:28.391Z' })).toBe(Date.UTC(2026, 11, 15, 20, 48, 28, 391));
		expect(stamp({})).toBe(0);
		expect(stamp(null)).toBe(0);
		expect(stamp({ geaendert: 'kaputt' })).toBe(0);
	});
});
