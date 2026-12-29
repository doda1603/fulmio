import { describe, expect, it } from 'vitest';
import { callersOf, directsOf, writersOf } from './directs';
import type { CrewChannel, VoicePerson } from './types';

const channel = (id: string, part: Partial<CrewChannel> = {}) => ({ id, kind: 'direct', name: id, last_message_at: null, ...part }) as CrewChannel;
const person = (user_id: string): VoicePerson => ({ id: `${user_id}-1`, user_id, username: user_id, muted: false });

describe('Direktnachrichten', () => {
	it('stellt die letzte nach oben und eine frisch begonnene davor', () => {
		const list = [channel('alt', { last_message_at: '2026-12-01T10:00:00Z' }), channel('haus', { kind: 'text' }), channel('neu', { last_message_at: '2026-12-27T10:00:00Z' }), channel('leer')];
		expect(directsOf(list, {}, null).map((c) => c.id)).toEqual(['leer', 'neu', 'alt']);
	});

	it('lässt Geschlossene weg, außer sie sind offen oder es klingelt', () => {
		const list = [channel('zu', { closed: true, last_message_at: '2026-12-01T10:00:00Z' })];
		expect(directsOf(list, {}, null)).toEqual([]);
		expect(directsOf(list, {}, 'zu')).toHaveLength(1);
		expect(directsOf(list, { zu: [person('ben')] }, null)).toHaveLength(1);
		expect(directsOf(list, { zu: [] }, null)).toEqual([]);
	});

	it('zeigt in der Leiste nur, wer ungelesen geschrieben hat und nicht stumm ist, die Neuesten zuerst', () => {
		const list = [
			channel('alt', { unread: 1, last_message_at: '2026-12-01T10:00:00Z' }),
			channel('gelesen', { unread: 0, last_message_at: '2026-12-28T10:00:00Z' }),
			channel('stumm', { unread: 4, notify: 'none', last_message_at: '2026-12-28T10:00:00Z' }),
			channel('neu', { unread: 2, last_message_at: '2026-12-27T10:00:00Z' }),
			channel('haus', { kind: 'text', unread: 9 })
		];
		expect(writersOf(list, 4).map((c) => c.id)).toEqual(['neu', 'alt']);
		expect(writersOf(list, 1).map((c) => c.id)).toEqual(['neu']);
	});

	it('klingelt nur, wenn der andere wartet, nicht im eigenen Gespräch und nicht in Kanälen', () => {
		const list = [channel('ben'), channel('eva'), channel('runde', { kind: 'voice' })];
		const voices = { ben: [person('ben')], eva: [person('eva'), person('ich')], runde: [person('tom')] };
		expect(callersOf(list, voices, 'ich').map((c) => c.call)).toEqual(['ben-1']);
	});
});
