import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { consequence, isUrgent, outcome, placeOfCase, REASONS, reasonLabel, reportTitle, removalsOf, settleLabel } from './reports';

describe('Gründe', () => {
	it('kennt dieselben wie der Server', () => {
		const go = readFileSync(resolve(process.cwd(), '../backend/internal/models/crew_reports.go'), 'utf8');
		const list = go.match(/CrewReportReasons = \[\]string\{([^}]*)\}/)?.[1] ?? '';
		expect([...list.matchAll(/"(\w+)"/g)].map((m) => m[1])).toEqual(REASONS.map((r) => r.id));
	});

	it('hat für einen späteren Grund trotzdem einen Text', () => {
		expect(reasonLabel('spam')).toBe('Spam oder Betrug');
		expect(reasonLabel('neu')).toBe('Etwas anderes');
	});

	it('weist nur bei Gefahr auf den Notruf hin', () => {
		expect(REASONS.filter((r) => isUrgent(r.id)).map((r) => r.id)).toEqual(['threat', 'children', 'violence']);
		expect(isUrgent(null)).toBe(false);
	});
});

describe('Ergebnis', () => {
	it('sagt dem, der gemeldet hat, was daraus wurde', () => {
		expect(outcome({ decision: '', target_name: 'ben' })).toBe('Wird noch geprüft');
		expect(outcome({ decision: 'both', target_name: 'ben' })).toBe('Die Nachricht wurde gelöscht und ben aus Crew ausgeschlossen');
	});

	it('nennt dem Betroffenen die Folge', () => {
		expect(consequence({ decision: 'removed' })).toMatch(/gelöscht/);
		expect(consequence({ decision: 'locked' })).toMatch(/ausgeschlossen/);
	});

	it('beschriftet den Knopf des Betreibers mit dem, was folgt', () => {
		expect([settleLabel('', false), settleLabel('message', false), settleLabel('', true), settleLabel('server', true)]).toEqual([
			'Kein Verstoß, schließen',
			'Nachricht löschen',
			'Person ausschließen',
			'Server löschen und Person ausschließen'
		]);
	});

	it('lässt nur dort mehr als die Nachricht löschen, wo es einen Server gibt', () => {
		expect(removalsOf({ kind: 'message', gone: false, channel_kind: 'text' })).toEqual(['message', 'channel', 'server']);
		expect(removalsOf({ kind: 'message', gone: true, channel_kind: 'voice' })).toEqual(['channel', 'server']);
		expect(removalsOf({ kind: 'message', gone: false, channel_kind: 'direct' })).toEqual(['message']);
		expect(removalsOf({ kind: 'message', gone: true, channel_kind: '' })).toEqual([]);
		expect(removalsOf({ kind: 'person', gone: false, channel_kind: '' })).toEqual([]);
	});
});

describe('Überschriften', () => {
	it('nennt Art, Person und Ort', () => {
		expect(reportTitle({ kind: 'message', target_name: 'ben' })).toBe('Nachricht von ben');
		expect(reportTitle({ kind: 'person', target_name: '' })).toBe('Gelöschtes Konto');
		expect(placeOfCase({ channel_id: 'c', channel_kind: 'text', channel_name: 'haus', server_name: 'WG' })).toBe('in #haus · WG');
		expect(placeOfCase({ channel_id: 'c', channel_kind: 'direct', channel_name: '', server_name: '' })).toBe('in einer Direktnachricht');
		expect(placeOfCase({ channel_id: 'c', channel_kind: '', channel_name: '', server_name: '' })).toBe('in einem Kanal, den es nicht mehr gibt');
		expect(placeOfCase({ channel_id: '', channel_kind: '', channel_name: '', server_name: '' })).toBe('');
	});
});
