import { describe, expect, it } from 'vitest';
import { lastLine, plainLine, sortTalks, talkLine, waitingLine, type DigestTalk } from './digest';
import { shortMoment } from './time';
import type { ChannelKind, CrewReply } from './types';

const reply = (part: Partial<CrewReply> = {}): CrewReply => ({ id: 1, author_name: 'anna', body: 'Hallo', has_images: false, ...part });
const talk = (kind: ChannelKind, name: string, ...ids: string[]): DigestTalk => ({ id: name, kind, name, people: ids.map((user_id) => ({ user_id, username: user_id })) });

describe('Letzte Nachricht auf der Karte', () => {
	it('nennt den Namen im Kanal, bei zweien nur, wenn er nicht schon darüber steht', () => {
		expect(lastLine({ kind: 'text', name: 'haus', last: reply() }, 'ben')).toBe('anna: Hallo');
		expect(lastLine({ kind: 'direct', name: 'anna', last: reply() }, 'ben')).toBe('Hallo');
		expect(lastLine({ kind: 'direct', name: 'anna', last: reply({ author_name: 'Assistent' }) }, 'ben')).toBe('Assistent: Hallo');
		expect(lastLine({ kind: 'direct', name: 'anna', last: reply({ author_name: 'ben' }) }, 'ben')).toBe('Du: Hallo');
	});

	it('sagt, was ohne Text geschickt wurde', () => {
		expect(lastLine({ kind: 'text', name: 'haus', last: reply({ body: '', has_images: true }) }, 'ben')).toBe('anna: Bild');
		expect(lastLine({ kind: 'text', name: 'haus', last: reply({ body: '', has_files: true, author_name: '' }) }, 'ben')).toBe('Gelöschtes Konto: Datei');
		expect(lastLine({ kind: 'text', name: 'haus', last: null }, 'ben')).toBe('Noch keine Nachricht für dich');
	});

	it('sagt, was aus einem Anruf geworden ist', () => {
		const call = { started_at: '', ended_at: '', seconds: 720, answered: true, people: [], count: 2 };
		const missed = { ...call, seconds: 20, answered: false };
		expect(lastLine({ kind: 'direct', name: 'anna', last: reply({ body: '', call }) }, 'ben')).toBe('Anruf · 12 Min.');
		expect(lastLine({ kind: 'direct', name: 'anna', last: reply({ body: '', call: missed }) }, 'ben')).toBe('Verpasster Anruf');
		expect(lastLine({ kind: 'direct', name: 'anna', last: reply({ body: '', call: missed, author_name: 'ben' }) }, 'ben')).toBe('Anruf · Nicht angenommen');
		expect(lastLine({ kind: 'voice', name: 'Runde', last: reply({ body: '', call }) }, 'ben')).toBe('Gespräch · 12 Min.');
	});

	it('zeigt keine Zeichen der Formatierung, auch wenn der Server mitten darin abschneidet', () => {
		expect(plainLine('## Plan für **Samstag**: [Karte](https://example.org/a) und `code`')).toBe('Plan für Samstag: Karte und code');
		expect(plainLine('- erstens **wicht…')).toBe('erstens wicht…');
		expect(plainLine('3 * 4 ist 12, @ben')).toBe('3 * 4 ist 12, @ben');
	});

	it('nennt heute die Uhrzeit, sonst den Tag', () => {
		const now = new Date(2026, 11, 28, 9, 0);
		expect(shortMoment(new Date(2026, 11, 28, 8, 5).toISOString(), now)).toBe('08:05');
		expect(shortMoment(new Date(2026, 11, 27, 23, 59).toISOString(), now)).toBe('Gestern');
		expect(shortMoment(new Date(2026, 10, 9, 12, 0).toISOString(), now)).toBe('9. Nov.');
	});
});

describe('Was auf eine Antwort wartet', () => {
	const invitation = { server_id: 's1', name: 'Familie', by_name: 'anna', member_count: 3 };
	const request = { id: 'r1', from_id: 'x', from_name: 'max', body: 'Hallo', created_at: '' };

	it('nennt eine Sache beim Namen, mehrere als Zahl', () => {
		expect(waitingLine({ invitations: [], requests: [] })).toBeNull();
		expect(waitingLine({ invitations: [invitation], requests: [] })).toBe('anna lädt dich auf „Familie“ ein');
		expect(waitingLine({ invitations: [], requests: [request] })).toBe('max möchte dir schreiben');
		expect(waitingLine({ invitations: [invitation], requests: [request] })).toBe('2 Anfragen warten auf dich');
	});
});

describe('Wer gerade redet', () => {
	it('unterscheidet einen Anruf für mich von einem laufenden Gespräch', () => {
		expect(talkLine(talk('direct', 'anna', 'anna'), 'ben')).toBe('anna ruft an');
		expect(talkLine(talk('direct', 'anna', 'ben'), 'ben')).toBe('Du rufst anna an');
		expect(talkLine(talk('direct', 'anna', 'anna', 'ben'), 'ben')).toBe('Im Gespräch mit anna');
	});

	it('zählt im Sprachkanal auf, wer da ist', () => {
		expect(talkLine(talk('voice', 'Runde', 'ben'), 'ben')).toBe('Nur du bist in „Runde“');
		expect(talkLine(talk('voice', 'Runde', 'anna'), 'ben')).toBe('anna ist in „Runde“');
		expect(talkLine(talk('voice', 'Runde', 'anna', 'ben'), 'ben')).toBe('anna und du reden in „Runde“');
		expect(talkLine(talk('voice', 'Runde', 'anna', 'eva', 'tom'), 'ben')).toBe('anna, eva und tom reden in „Runde“');
		expect(talkLine(talk('voice', 'Runde', 'anna', 'eva', 'tom', 'max'), 'ben')).toBe('anna, eva und 2 weitere reden in „Runde“');
	});

	it('stellt den Anruf nach oben, dann das eigene Gespräch', () => {
		const talks = [talk('voice', 'voll', 'anna', 'eva', 'tom'), talk('voice', 'meins', 'ben', 'max'), talk('direct', 'anna', 'anna')];
		expect(sortTalks(talks, 'ben').map((t) => t.name)).toEqual(['anna', 'meins', 'voll']);
	});
});
