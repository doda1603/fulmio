import { describe, expect, it } from 'vitest';
import { addNewer, addOlder, applyChanges, applyLive, findMessage, logFrom, lostPictures, missedIn, placeOf, rowsOf, tailOf, type ChannelLog } from './log';
import { message } from './testData';
import type { CrewMessage } from './types';

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i));
const ids = (log: ChannelLog) => log.blocks.flatMap((b) => b.messages.map((m) => m.id));
const page = (messages: CrewMessage[], more_before = false, more_after = false) => ({ messages, rev: messages.at(-1)?.rev ?? 0, more_before, more_after });

describe('Verlauf', () => {
	it('weiß, ob die erste ungelesene Nachricht über dem geladenen Teil liegt', () => {
		const middle = logFrom(page(range(51, 100), true, true));
		expect([20, 50, 51, 99, 100, 200].map((after) => placeOf(middle, after))).toEqual(['above', 'above', 'here', 'here', 'below', 'below']);
		// Everything loaded: then there is nowhere left to go
		expect(placeOf(logFrom(page(range(51, 100))), 20)).toBe('here');
		expect(placeOf(logFrom(page(range(51, 100))), 200)).toBe('here');
	});

	it('zählt nur, was oberhalb wartet, auch wenn es schon als gelesen gilt', () => {
		const end = logFrom(page(range(951, 1000), true));
		expect(missedIn(end, { last_read_id: 10, unread: 990 }, undefined)).toBe(990);
		expect(missedIn(end, { last_read_id: 960, unread: 40 }, undefined)).toBe(0);
		expect(missedIn(end, { last_read_id: 10, unread: 0 }, undefined)).toBe(0);
		expect(missedIn(end, { last_read_id: 1000, unread: 0 }, { after: 10, count: 990 })).toBe(990);
		expect(missedIn(end, { last_read_id: 1000, unread: 3 }, { after: 10, count: 990 })).toBe(993);
		// Someone has jumped back even further, then it lies below
		expect(missedIn(logFrom(page(range(1, 5), false, true)), { last_read_id: 10, unread: 990 }, undefined)).toBe(0);
	});

	it('hängt Neues an und lässt die übrigen Blöcke unberührt', () => {
		const log = logFrom(page(range(1, 100)));
		const { log: next, gap } = applyLive(log, 101, message(101));
		expect(gap).toBe(false);
		expect(next.rev).toBe(101);
		expect(next.blocks).toHaveLength(3);
		expect(next.blocks[0]).toBe(log.blocks[0]);
		expect(next.blocks[1]).toBe(log.blocks[1]);
	});

	it('merkt eine Lücke und behält seine Nummer', () => {
		const log = logFrom(page(range(1, 3)));
		const { log: next, gap } = applyLive(log, 5, message(5));
		expect(gap).toBe(true);
		expect(next.rev).toBe(3);
		const full = applyChanges(next, { messages: [message(4), message(5)], rev: 5, reset: false })!;
		expect(full.rev).toBe(5);
		// 5 was already there, the missed 4 still belongs before it
		expect(ids(full)).toEqual([1, 2, 3, 4, 5]);
	});

	it('sortiert Verpasstes auch am Rand eines Blocks richtig ein', () => {
		const log = logFrom(page([...range(1, 50), ...range(52, 60)]));
		const full = applyLive(log, 61, message(51, { rev: 61 })).log;
		expect(ids(full)).toEqual(range(1, 60).map((m) => m.id));
		expect(full.blocks[1]).toBe(log.blocks[1]);
	});

	it('nimmt dieselbe Nachricht nur einmal und eine ältere Fassung nie', () => {
		let log = logFrom(page(range(1, 3)));
		log = applyLive(log, 4, message(2, { rev: 4, body: 'neu' })).log;
		expect(applyLive(log, 4, message(2, { rev: 4, body: 'neu' })).log.rev).toBe(4);
		expect(findMessage(applyLive(log, 2, message(2)).log, 2)?.body).toBe('neu');
		expect(ids(log)).toEqual([1, 2, 3]);
	});

	it('zieht Zitate mit, wenn das Original geändert oder gelöscht wird', () => {
		const answer = message(3, { reply: { id: 1, author_name: 'Anna', body: 'Nachricht 1', has_images: false } });
		const log = logFrom(page([message(1), message(2), answer]));
		const edited = applyLive(log, 4, message(1, { rev: 4, body: 'anders\nals vorher' })).log;
		expect(findMessage(edited, 3)?.reply?.body).toBe('anders als vorher');
		const gone = applyLive(edited, 5, message(1, { rev: 5, deleted: true, body: '' })).log;
		expect(ids(gone)).toEqual([2, 3]);
		expect(findMessage(gone, 3)).toMatchObject({ reply: undefined, reply_gone: true });
	});

	it('setzt nach einem Sprung in die Vergangenheit nichts Falsches an', () => {
		const log = logFrom(page(range(10, 20), true, true));
		expect(ids(applyLive(log, 100, message(100)).log)).toEqual(ids(log));
		const older = addOlder(log, page(range(5, 10), false, true));
		expect(ids(older)).toEqual(range(5, 20).map((m) => m.id));
		expect(older.moreBefore).toBe(false);
		const newer = addNewer(older, page(range(20, 25), true, false));
		expect(ids(newer)).toEqual(range(5, 25).map((m) => m.id));
		expect(newer.moreAfter).toBe(false);
	});

	it('beginnt neu, wenn zu viel passiert ist, und hebt nur das Ende auf', () => {
		const log = logFrom(page(range(1, 130)));
		expect(applyChanges(log, { messages: [], rev: 900, reset: true })).toBeNull();
		const tail = tailOf(log)!;
		expect(ids(tail)).toEqual(range(81, 130).map((m) => m.id));
		expect(tail.moreBefore).toBe(true);
		expect(tailOf({ ...log, moreAfter: true })).toBeNull();
		expect(tailOf(logFrom(page(range(1, 20))))!.moreBefore).toBe(false);
	});
});

describe('Bilder, die verschwinden', () => {
	const image = (id: string, gone?: 'expired') => ({ id, mime: 'image/jpeg', width: 4, height: 3, size: 9, gone });
	const log = logFrom(page([message(1, { images: [image('a'), image('b')] }), message(2, { images: [image('c')] }), message(3)]));

	it('nennt abgelaufene und die einer gelöschten Nachricht', () => {
		const expired = applyLive(log, 4, message(1, { rev: 4, images: [image('a', 'expired'), image('b')] })).log;
		expect(lostPictures(log, expired)).toEqual(['a']);
		const deleted = applyLive(expired, 5, message(2, { rev: 5, deleted: true })).log;
		expect(lostPictures(expired, deleted)).toEqual(['c']);
	});

	it('nennt nichts, wenn sich nur der Text oder eine Reaktion ändert', () => {
		const edited = applyLive(log, 4, message(1, { rev: 4, body: 'Neu', images: [image('a'), image('b')] })).log;
		expect(lostPictures(log, edited)).toEqual([]);
		expect(lostPictures(log, applyLive(log, 4, message(4)).log)).toEqual([]);
	});
});

describe('Zeilen', () => {
	const kinds = (rows: ReturnType<typeof rowsOf>) => rows.map((r) => (r.kind === 'message' ? (r.head ? 'kopf' : 'weiter') : r.kind));

	it('fasst Nachrichten derselben Person zusammen', () => {
		const messages = [
			message(1), message(2), message(3, { author_id: 'ben' }), message(4, { author_id: 'ben', reply_gone: true }),
			message(5, { author_id: 'ben', created_at: new Date(2026, 11, 27, 12, 30).toISOString() }),
			message(6, { author_id: 'ben', author_kind: 'system', body: 'joined', created_at: new Date(2026, 11, 28, 9).toISOString() }),
			message(7, { author_id: 'ben', created_at: new Date(2026, 11, 28, 9, 1).toISOString() })
		];
		expect(kinds(rowsOf(messages, undefined, null, 'anna'))).toEqual(['day', 'kopf', 'weiter', 'kopf', 'kopf', 'kopf', 'day', 'system', 'kopf']);
	});

	it('setzt die Linie „Neu“ vor die erste ungelesene Nachricht, auch am Anfang eines Blocks', () => {
		expect(kinds(rowsOf([message(1), message(2), message(3)], undefined, 1, 'ich'))).toEqual(['day', 'kopf', 'unread', 'kopf', 'weiter']);
		expect(kinds(rowsOf([message(5), message(6)], message(4), 4, 'ich'))).toEqual(['unread', 'kopf', 'weiter']);
		expect(kinds(rowsOf([message(5)], message(4), 3, 'ich'))).toEqual(['weiter']);
	});
});
