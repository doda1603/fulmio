import { beforeEach, describe, expect, it } from 'vitest';
import { badgeOf, entrance, HOME, isQuiet, lastIn, lastServer, listed, mayRemove, neighbour, partingText, placeOf, rememberChannel, serverInitials, serverNote, talkersIn } from './servers';
import type { CrewChannel } from './types';

const channel = (id: string, part: Partial<CrewChannel> = {}) => ({ id, kind: 'text', server_id: 's1', name: id, notify: 'all', unread: 0, mentions: 0, ...part }) as CrewChannel;
const direct = (id: string, part: Partial<CrewChannel> = {}) => channel(id, { kind: 'direct', server_id: '', ...part });

describe('Server', () => {
	it('ordnet Direktnachrichten keinem Server zu', () => {
		expect([placeOf(channel('a')), placeOf(direct('b'))]).toEqual(['s1', HOME]);
	});

	it('zählt am Server nur Erwähnungen, zwischen zweien jede Nachricht', () => {
		const list = [channel('a', { unread: 7, mentions: 1 }), channel('b', { unread: 2 }), channel('c', { server_id: 's2', unread: 9 }), direct('d', { unread: 3 })];
		expect(badgeOf(list, 's1')).toEqual({ unread: true, hot: 1 });
		expect(badgeOf(list, 's2')).toEqual({ unread: true, hot: 0 });
		expect(badgeOf(list, HOME)).toEqual({ unread: true, hot: 3 });
	});

	it('lässt Stummes und Geschlossenes in Ruhe', () => {
		const list = [channel('a', { unread: 7, mentions: 1, notify: 'none' }), direct('d', { unread: 0, closed: true })];
		expect([badgeOf(list, 's1'), badgeOf(list, HOME)]).toEqual([{ unread: false, hot: 0 }, { unread: false, hot: 0 }]);
	});

	it('öffnet den zuletzt offenen Kanal, sonst den ersten zum Schreiben', () => {
		const list = [channel('runde', { kind: 'voice' }), channel('allgemein'), channel('fest'), direct('ben')];
		expect(entrance(list, 's1', 'fest')).toBe('fest');
		expect(entrance(list, 's1', 'weg')).toBe('allgemein');
		expect(entrance([list[0]], 's1', undefined)).toBe('runde');
		expect(entrance(list, 's2', undefined)).toBeNull();
		// In direct messages none opens by itself, otherwise it would count as read
		expect(entrance(list, HOME, undefined)).toBeNull();
		expect(entrance(list, HOME, 'ben')).toBe('ben');
	});

	it('sagt unter dem Namen, wer redet und was neu ist', () => {
		const person = (username: string) => ({ id: `${username}-1`, user_id: username, username, muted: false });
		const list = [channel('a', { unread: 3 }), channel('b', { unread: 2 }), channel('runde', { kind: 'voice' }), channel('halle', { kind: 'voice' }), channel('fremd', { server_id: 's2', unread: 1, mentions: 2 })];
		const talkers = talkersIn(list, { runde: [person('anna'), person('ben')], halle: [person('ben')], fremd: [person('eva')] }, 's1');
		expect(talkers).toEqual(['anna', 'ben']);
		expect(serverNote(list, 's1', talkers)).toBe('anna und ben reden gerade · Neues in 2 Kanälen');
		expect(serverNote(list, 's2', [])).toBe('2 Erwähnungen');
		expect(serverNote(list.slice(0, 1), 's1', ['anna'])).toBe('anna redet gerade · Neues in a');
		expect(serverNote([channel('a')], 's1', ['a', 'b', 'c'])).toBe('3 reden gerade');
		expect(serverNote([channel('a')], 's1', [])).toBe('');
	});

	it('gilt erst als stumm, wenn jeder Kanal stumm ist', () => {
		const off = { notify: 'none' as const, unread: 5 };
		expect(isQuiet([channel('a', off), channel('b', off)], 's1')).toBe(true);
		expect(serverNote([channel('a', off)], 's1', [])).toBe('Stumm');
		expect(isQuiet([channel('a', off), channel('b')], 's1')).toBe(false);
		expect(isQuiet([], 's1')).toBe(false);
	});

	it('geht mit den Tasten durch die Liste, wie sie dasteht', () => {
		const list = listed([channel('a'), channel('reden', { kind: 'voice' }), channel('b', { unread: 2 }), channel('c', { unread: 1, notify: 'none' }), channel('fremd', { server_id: 's2' })], 's1');
		expect(list.map((c) => c.id)).toEqual(['a', 'b', 'c', 'reden']);
		expect(neighbour(list, 'a', 1)).toBe('b');
		expect(neighbour(list, 'a', -1)).toBe('reden');
		expect(neighbour(list, 'reden', 1)).toBe('a');
		expect(neighbour(list, null, 1)).toBe('a');
		expect(neighbour(list, null, -1)).toBe('reden');
	});

	it('springt auf Wunsch nur dorthin, wo etwas neu und nicht stumm ist', () => {
		const list = [channel('a'), channel('b', { unread: 2 }), channel('c', { unread: 1, notify: 'none' })];
		expect(neighbour(list, 'a', -1, true)).toBe('b');
		expect(neighbour(list, 'b', 1, true)).toBeNull();
		expect(neighbour([], null, 1)).toBeNull();
	});

	it('kürzt Namen zu zwei Zeichen', () => {
		expect(['Familie Basi', 'familie', 'WG', '🏡 Haus', 'Ä', '!!'].map(serverInitials)).toEqual(['FB', 'Fa', 'WG', 'Ha', 'Ä', '?']);
		// This is what the servers from the migration are called, otherwise each would show "Sv"
		expect(['Server von anna', 'Server von ben', 'Die'].map(serverInitials)).toEqual(['SA', 'SB', 'Di']);
	});

	it('zeigt „Entfernen“ nur, wem es erlaubt ist', () => {
		expect([mayRemove('owner', 'mod'), mayRemove('owner', 'owner'), mayRemove('mod', 'member'), mayRemove('mod', 'mod'), mayRemove('member', 'member')]).toEqual([true, false, true, false, false]);
	});

	it('sagt vor dem Verlassen, was aus dem Server wird', () => {
		expect(partingText({ role: 'owner', member_count: 1 })).toContain('gelöscht');
		expect(partingText({ role: 'owner', member_count: 3 })).toContain('geht an den Moderator');
		expect(partingText({ role: 'member', member_count: 3 })).not.toContain('geht an');
	});
});

describe('Zuletzt offener Kanal', () => {
	beforeEach(() => localStorage.clear());

	it('wird je Server gemerkt und verträgt Unsinn im Speicher', () => {
		rememberChannel('s1', 'a');
		rememberChannel(HOME, 'ben');
		rememberChannel('s1', 'b');
		expect([lastIn('s1'), lastIn(HOME), lastIn('s2')]).toEqual(['b', 'ben', undefined]);
		// The tab for servers goes back to the latest one, also after somebody was in a chat
		rememberChannel('s2', 'c');
		expect(lastServer()).toBe('s2');
		rememberChannel('s1', 'a');
		rememberChannel(HOME, 'eva');
		expect(lastServer()).toBe('s1');
		localStorage.setItem('crew_last_channels', '{kaputt');
		expect(lastIn('s1')).toBeUndefined();
	});
});
