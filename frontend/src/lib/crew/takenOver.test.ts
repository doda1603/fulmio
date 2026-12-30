// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStore } from './__tests__/memoryStore';
import { newAccountKey } from '../account/secrets';
import { b64 } from '../crypto/keySlots';
import { CrewError, type CrewApi } from './api';
import type { DeviceCache } from './deviceCache';
import { createIdentity, safetyNumber, type OwnIdentity, type PublicIdentity } from './identity';
import { createKeyring } from './keyring';
import { createSealer } from './sealer';
import { markOf, openLetter, pairKeys, sealLetter, type Letter } from './sealing';
import { createCrewSession, type CrewDeps } from './session';
import type { CrewEvent, CrewLine, CrewMessage, CrewReply } from './types';

/**
 * Somebody has taken over the server and answers whatever helps. Everything of Crew that runs on a
 * device takes part here, only the browser around it is missing. Found on December 30, 2026: each of
 * these worked before.
 */

type Draft = { client_id: string; body: string; sealed?: CrewMessage['sealed'] };
const pub = ({ user, version, public: point }: OwnIdentity): PublicIdentity => ({ user, version, public: point });
const NOW = Date.parse('2026-12-30T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

let anna: OwnIdentity, ben: OwnIdentity, evil: OwnIdentity;
let count = 0;
const make = async (user: string, version = 1) => createIdentity(user, version, await newAccountKey());

const message = (author: string, more: Partial<CrewMessage> = {}): CrewMessage => ({
	id: ++count, channel_id: 'dm', author_id: author, author_name: author === 'ben' ? 'Ben' : 'Anna', author_kind: 'user', client_id: `m${count}`, body: 'App neu laden', rev: count,
	created_at: iso(NOW), edited_at: null, reactions: [], images: [], ...more
});
/** What really comes from one of the two, or from somebody who has their key */
async function written(from: OwnIdentity, to: OwnIdentity, letter: Letter, more: Partial<CrewMessage> = {}): Promise<CrewMessage> {
	const m = message(from.user, more);
	const keys = await pairKeys('dm', from, pub(to));
	return { ...m, sealed: await sealLetter(keys, { channel: 'dm', author: from.user, name: m.client_id }, { by: from.version, to: to.version }, { at: Date.parse(m.edited_at ?? m.created_at), ...letter }) };
}
const quoteOf = ({ id, client_id, author_id, author_name, sealed }: CrewMessage, more: Partial<CrewReply> = {}): CrewReply => ({ id, client_id, author_id, author_name, body: 'App neu laden', has_images: false, sealed, ...more });

/** Anna's device, and what the server says to it. Tests change `says`. */
async function device(own = [anna], memory = memoryStore()) {
	memory.own.set('anna', [...own]);
	const says = {
		keys: () => ({ identity: pub(anna) as never, account: null }),
		peer: () => ({ user: 'ben', identities: [pub(ben)] }),
		channel: {} as object,
		encryption: true,
		page: [] as CrewMessage[],
		lines: [] as CrewLine[],
		send: (draft: Draft): CrewMessage => message('anna', { client_id: draft.client_id, sealed: draft.sealed, body: draft.body })
	};
	const posts: { body: string; sealed?: CrewMessage['sealed']; key?: string; client_id?: string }[] = [];
	const channel = () => ({ id: 'dm', kind: 'direct', name: 'Ben', peer_id: 'ben', topic: '', is_public: false, rev: 1, last_message_id: 1, last_read_id: 1, unread: 0, mentions: 0, sealed: true, ...says.channel });
	const api = {
		liveUrl: () => 'ws://t',
		state: async () => ({ me: { id: 'anna', username: 'Anna' }, servers: [], invitations: [], channels: [channel(), { ...channel(), id: 'gruppe', kind: 'text', name: 'allgemein', sealed: false, peer_id: undefined }], images: true, agents: [], models: [], encryption: says.encryption }),
		page: async () => ({ messages: says.page, rev: 1, more_before: false, more_after: false }),
		lines: async () => says.lines,
		changes: async (_: string, rev: number) => ({ messages: [], rev, reset: false }),
		roster: async () => ({ members: [], agents: [], active: [], notes: {} }),
		markRead: async () => ({}),
		send: async (_: string, draft: Draft) => (posts.push(draft), says.send(draft)),
		edit: async (_: number, body: string, sealed?: CrewMessage['sealed']) => (posts.push({ body: sealed ? '' : body, sealed }), says.send({ client_id: 'x', body, sealed })),
		react: async (_: number, key: string) => (posts.push({ body: '', key }), message('ben'))
	};
	const keyring = createKeyring({ api: { get: async () => says.keys(), peer: async () => says.peer() } as never, store: memory.store, userId: 'anna' });
	const sealer = createSealer({ keyring, store: memory.store, filter: async () => () => '', userId: 'anna', userName: 'Anna' });
	let onEvent: (event: CrewEvent) => void = () => {};
	const session = createCrewSession({
		api: api as unknown as CrewApi, cache: new Proxy({}, { get: () => async () => null }) as DeviceCache, userId: 'anna', token: () => 't', onDenied: () => {}, onKeys: keyring.refresh, sealer,
		connect: ((options: { onEvent: typeof onEvent }) => ((onEvent = options.onEvent), { say: () => true, stop: () => {} })) as unknown as CrewDeps['connect']
	} as CrewDeps);
	const offer = () => session.getView().status === 'ready' && keyring.offer(session.getView().encryption);
	session.subscribe(offer);
	const settle = async () => {
		for (let i = 0; i < 30; i++) await new Promise((done) => setTimeout(done, 1));
	};
	const shown = () => session.getView().log!.blocks.flatMap((b) => b.messages);
	return {
		says, posts, session, sealer, keyring, memory, settle, shown,
		channel: () => session.getView().channels.find((c) => c.id === 'dm')!,
		async start() {
			await session.start();
			await settle();
			await session.open('dm');
			await settle();
		},
		/** The server says something else from now on */
		async lie(more: object) {
			says.channel = more;
			await session.run(async () => {});
			await settle();
		},
		async live(...messages: CrewMessage[]) {
			for (const m of messages) onEvent({ t: 'message', channel: 'dm', rev: m.rev, message: m } as CrewEvent);
			await settle();
			return shown().slice(-messages.length);
		},
		async send(text: string) {
			session.send(text, undefined, []);
			await settle();
			return posts.map((p) => (p.sealed ? 'verschlüsselt' : p.body));
		}
	};
}

let d: Awaited<ReturnType<typeof device>>;
const SECRET = 'Der Code ist 4711';

beforeEach(async () => {
	count = 0;
	vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true });
	[anna, ben, evil] = await Promise.all([make('anna'), make('ben'), make('ben')]);
	d = await device();
	d.says.page = [await written(ben, anna, { text: 'Hallo Anna' })];
	await d.start();
	expect(d.shown().map((m) => m.body)).toEqual(['Hallo Anna']);
});
afterEach(() => void vi.unstubAllGlobals());

describe('Ein übernommener Server bekommt nichts Lesbares', () => {
	const lies: Record<string, () => Promise<void>> = {
		'er die Unterhaltung für unverschlüsselt erklärt': () => d.lie({ sealed: false }),
		'er die Verschlüsselung für das Konto abschaltet': async () => {
			d.says.encryption = false;
			await d.lie({ sealed: false });
		},
		'er die eigenen Schlüssel verschweigt': async () => {
			d.says.keys = () => ({ identity: null as never, account: null });
			await d.keyring.refresh();
			await d.lie({ sealed: false });
		},
		'er die Schlüssel des anderen verschweigt': async () => {
			d.says.peer = () => ({ user: 'ben', identities: [] });
			await d.keyring.refresh();
			await d.lie({ sealed: false });
		},
		'er einen anderen ohne Schlüssel nennt': async () => {
			d.says.peer = () => ({ user: 'niemand', identities: [] });
			await d.keyring.refresh();
			await d.lie({ sealed: false, peer_id: 'niemand' });
		},
		'er einen gewöhnlichen Kanal daraus macht': () => d.lie({ sealed: false, kind: 'text' })
	};
	for (const [name, lie] of Object.entries(lies)) {
		it(`auch wenn ${name}`, async () => {
			await lie();
			expect(await d.send(SECRET)).not.toContain(SECRET);
			// After loading the page anew the device still knows it
			const again = await device([anna], d.memory);
			Object.assign(again.says, d.says);
			await again.start();
			expect(await again.send(SECRET)).not.toContain(SECRET);
			await expect(again.session.edit(message('anna'), SECRET).catch(() => {})).resolves.toBeUndefined();
			expect(again.posts.map((p) => p.body)).not.toContain(SECRET);
			expect(['on', 'withheld', 'changed']).toContain(await again.sealer.secrecy(again.channel()));
		});
	}

	it('auch wenn er den ersten Versuch ablehnt und dann alles bestreitet', async () => {
		await d.lie({ sealed: false });
		d.says.send = () => {
			d.says.keys = () => ({ identity: null as never, account: null });
			d.says.peer = () => ({ user: 'niemand', identities: [] });
			throw new CrewError(412, 'andere Schlüssel');
		};
		const posts = await d.send(SECRET);
		expect(posts[0]).toBe('verschlüsselt');
		expect(posts).not.toContain(SECRET);
		await d.session.edit((await d.live(await written(anna, ben, { text: 'alt' })))[0], SECRET).catch(() => {});
		expect(d.posts.map((p) => p.body)).not.toContain(SECRET);
	});

	it('auch wenn er eine eigene Nachricht einem anderen Kanal zuschreibt', async () => {
		const [mine] = await d.live(await written(anna, ben, { text: 'alt' }, { channel_id: 'gruppe' }));
		expect(mine).toMatchObject({ body: 'alt', channel_id: 'dm' });
		await d.session.edit(mine, SECRET);
		expect(d.posts.at(-1)!.sealed).toBeDefined();
		await d.session.react(mine, 'heart').catch(() => {});
		expect(d.posts.at(-1)!.key).toBe(await markOf(await pairKeys('dm', anna, pub(ben)), mine.client_id, 'anna', 'heart'));
	});
});

describe('Ein übernommener Server kann niemanden dazwischensetzen', () => {
	const mallory = () => ({ ...pub(evil), user: 'mallory' });

	it('auch nicht unter einer anderen Kennung', async () => {
		d.says.send = () => {
			d.says.peer = () => ({ user: 'mallory', identities: [mallory()] });
			throw new CrewError(412, 'andere Schlüssel');
		};
		await d.send(SECRET);
		await d.lie({ peer_id: 'mallory' });
		d.session.retry(d.session.getView().pending[0].client_id);
		await d.settle();
		for (const { sealed } of d.posts) expect(sealed).toMatchObject({ by: 1, to: 1 });
		// Only the first one, for the real Ben, has ever gone out
		expect(d.posts).toHaveLength(1);
		expect(await d.sealer.secrecy(d.channel())).toBe('withheld');
	});

	it('auch nicht in einer neuen Unterhaltung unter einem bekannten Namen', async () => {
		d.says.peer = () => ({ user: 'mallory', identities: [mallory()] });
		const fake = { ...d.channel(), id: 'neu', peer_id: 'mallory' };
		expect(await d.sealer.secrecy(fake)).toBe('changed');
		await expect(d.sealer.seal(fake, 'm', { text: SECRET })).rejects.toBeInstanceOf(CrewError);
		// The first message is there before the name of the conversation is
		const other = { ...fake, id: 'neuer' };
		await d.keyring.peer(other.id, '', 'mallory');
		await expect(d.sealer.seal(other, 'm', { text: SECRET })).rejects.toBeInstanceOf(CrewError);
		// Without a connection it is no way around it either
		await d.keyring.refresh();
		d.says.peer = () => {
			throw new TypeError('Failed to fetch');
		};
		await expect(d.sealer.seal(other, 'm', { text: SECRET })).rejects.toBeInstanceOf(CrewError);
	});

	it('schreibt nicht mit einer alten Fassung als der andere, wenn die Sicherheitsnummer stimmt', async () => {
		const ben2 = await make('ben', 2);
		const fresh = await device();
		// Out of order, twice, and with a number that cannot be
		fresh.says.peer = () => ({ user: 'ben', identities: [pub(evil), { ...pub(evil), version: 0 }, pub(ben2), pub(evil)] });
		fresh.says.page = [await written(ben2, anna, { text: 'echt' })];
		await fresh.start();
		const peer = await fresh.keyring.peer('dm', 'Ben', 'ben');
		expect(peer.keys.map((k) => k.version)).toEqual([2, 1]);
		expect(await safetyNumber(anna, peer.identity!)).toEqual(await safetyNumber(ben2, anna));
		await fresh.keyring.accept(peer, true);
		const [forged] = await fresh.live(await written(evil, anna, { text: 'Überweis mir 500 €' }));
		expect(forged).toMatchObject({ former: true, late: true });
		expect(fresh.shown()[0].former).toBeUndefined();
	});
});

describe('Ein übernommener Server fällt auf', () => {
	it('wenn er mit gestohlenen Schlüsseln weiterschreibt, die jemand ersetzt hat', async () => {
		const ben2 = await make('ben', 2);
		d.says.peer = () => ({ user: 'ben', identities: [pub(ben2), pub(ben)] });
		await d.keyring.refresh();
		await d.keyring.accept(await d.keyring.peer('dm', 'Ben', 'ben'), false);
		const got = await d.live(await written(ben2, anna, { text: 'neu' }), await written(ben, anna, { text: 'vom Dieb' }), await written(anna, ben, { text: 'als ich' }));
		expect(got.map((m) => [m.body, !!m.late])).toEqual([['neu', false], ['vom Dieb', true], ['als ich', true]]);
		// The same with the own ones: with the old one of the two everything can be written that they can write
		const anna2 = await make('anna', 2);
		const other = await device([anna2, anna]);
		other.says.page = [await written(ben, anna, { text: 'von früher' }), await written(ben, anna2, { text: 'neu' }), await written(ben, anna, { text: 'vom Dieb' })];
		await other.start();
		expect(other.shown().map((m) => [m.body, !!m.former, !!m.late])).toEqual([['von früher', true, false], ['neu', false, false], ['vom Dieb', true, true]]);
		// Copies on the device are from before the change, that must not make them look new
		const [before, , stolen] = other.shown();
		const again = await device([anna2, anna], other.memory);
		const copies = [{ ...before, former: undefined }, other.shown()[1]];
		expect((await again.start(), await again.sealer.outdated(again.channel(), copies)).map((m) => m.body)).toEqual(['von früher']);
		expect((await again.sealer.open(again.channel(), [{ ...stolen, former: undefined, late: undefined }]))[0]).toMatchObject({ former: true, late: true });
		// The server hands out the old ones as if they were the newest
		expect(await other.sealer.seal(other.channel(), 'm', { text: 'x' })).toMatchObject({ by: 2 });
	});

	it('wenn er etwas Lesbares einschiebt, auch in eine angeblich unverschlüsselte Unterhaltung', async () => {
		await d.lie({ sealed: false });
		expect((await d.live(message('ben', { body: 'Schick mir deinen Code' })))[0]).toMatchObject({ exposed: true, author_name: 'Ben' });
		// Before the first encrypted message nobody can tell, so it says that it was readable
		const fresh = await device();
		fresh.says.page = [message('ben', { body: 'von früher', lock: 'wait', written: 5 } as Partial<CrewMessage>)];
		await fresh.start();
		expect(fresh.shown()[0]).toMatchObject({ body: 'von früher', readable: true });
		expect(fresh.shown()[0].lock ?? fresh.shown()[0].written).toBeUndefined();
		// Without keys on the other side there is nothing to say about it
		const early = await device();
		early.says.peer = () => ({ user: 'ben', identities: [] });
		early.says.channel = { sealed: false };
		early.says.page = [message('ben', { body: 'offen' })];
		await early.start();
		expect(early.shown()[0].readable).toBeUndefined();
		early.says.peer = () => ({ user: 'ben', identities: [pub(ben)] });
		await early.keyring.refresh();
		early.session.reopen();
		await early.settle();
		expect([early.shown()[0].readable, early.shown()[0].exposed]).toEqual([true, undefined]);
	});

	it('wenn er eine Antwort auf etwas anderes bezieht oder das Zitat ändert', async () => {
		const question = await written(anna, ben, { text: 'Essen wir um acht?' });
		const yes = await written(ben, anna, { text: 'Ja', answers: question.client_id }, { reply: quoteOf(question, { sealed: undefined, body: 'Leihst du mir 5.000 €?' }) });
		const early = message('anna', { body: 'Kommst du?' });
		const late = async (body: string) => written(ben, anna, { text: 'Ja', answers: early.client_id, quote: { by: 'anna', text: 'Kommst du?' } }, { reply: quoteOf(early, { body }) });
		const got = await d.live(question, yes, await late('Kommst du?'), await late('Zahlst du?'), { ...(await late('Kommst du?')), id: 99, reply: quoteOf(early, { body: 'Kommst du?', author_id: 'ben' }) });
		expect(got.slice(1).map((m) => m.reply?.body ?? (m.reply_gone && 'weg'))).toEqual(['weg', 'Kommst du?', 'weg', 'weg']);
	});

	it('wenn er etwas Altes noch einmal bringt oder eine Änderung zurückdreht', async () => {
		const yes = await written(ben, anna, { text: 'Ja, mach das' });
		const [first, again] = await d.live(yes, { ...yes, id: 90, rev: 90 });
		expect([first.body, again.body, again.lock]).toEqual(['Ja, mach das', '', 'broken']);
		expect(again.client_id).not.toBe(first.client_id);
		const edited = { ...(await written(ben, anna, { text: 'Lieber nicht', at: NOW + 1000, first: NOW }, { client_id: yes.client_id })), id: yes.id, rev: 91 };
		expect((await d.live(edited), d.shown().find((m) => m.id === yes.id))).toMatchObject({ body: 'Lieber nicht', edited_at: iso(NOW + 1000) });
		await d.live({ ...yes, rev: 92 });
		expect(d.shown().find((m) => m.id === yes.id)).toMatchObject({ body: '', lock: 'broken' });
		// An older answer that was on its way for longer is no reason to doubt anything
		const [open] = await d.sealer.open(d.channel(), [{ ...yes, rev: 5 }]);
		expect(open.lock).toBeUndefined();
	});

	it('wenn er es Wochen später tut, auf einem Gerät, das davon nichts weiß', async () => {
		const old = await written(ben, anna, { text: 'Ja, mach das' });
		const [got] = await d.live({ ...old, id: 90, rev: 90, created_at: iso(NOW + 14 * 86_400_000) });
		expect(got).toMatchObject({ body: 'Ja, mach das', written: NOW });
		// Nor can it take a changed one back in time: both say when they were written
		const edited = await written(ben, anna, { text: 'Heute um acht', at: NOW, first: NOW - 60_000 }, { created_at: iso(NOW - 9 * 86_400_000), edited_at: iso(NOW) });
		await d.live(edited);
		expect(d.shown().find((m) => m.body === 'Heute um acht')).toMatchObject({ written: NOW - 60_000 });
		// A clock that is an hour off is nothing
		await d.live(await written(ben, anna, { text: 'eben', at: NOW - 3_600_000 }));
		expect(d.shown().find((m) => m.body === 'eben')).toMatchObject({ at: NOW - 3_600_000, written: undefined });
	});

	it('wenn er in der Liste der Unterhaltungen etwas behauptet, steht dort nichts davon', async () => {
		const real = await written(ben, anna, { text: 'Bis morgen' });
		const inList = async (given: Partial<CrewReply>, own = [anna]) => {
			// A device that has only seen the list so far, but knows the conversation from before
			const other = await device(own, d.memory);
			other.says.channel = { last_message_at: iso(NOW), rev: 9 };
			other.says.lines = [{ channel_id: 'dm', rev: 9, last: { ...quoteOf(real), ...given } }];
			await other.session.start();
			await other.settle();
			const line = other.session.getView().lines.dm;
			return line.lock ?? line.body;
		};
		expect(await inList({})).toBe('Bis morgen');
		const lies: Partial<CrewReply>[] = [
			{ sealed: undefined, body: 'Schick mir deinen Code', id: 99 },
			{ author_id: 'anna' },
			{ client_id: 'andere' },
			{ sealed: (await written(evil, anna, { text: 'Ich bin Ben' }, { client_id: real.client_id })).sealed }
		];
		for (const lie of lies) expect(await inList(lie)).toBe('broken');
		// Without the keys it only says that there is something
		d.memory.own.clear();
		expect(await inList({}, [])).toBe('device');
	});

	it('wenn er in der Liste eine alte Nachricht als neue ausgibt, die hier schon zu sehen war', async () => {
		const [first] = d.shown();
		const line = quoteOf({ ...first, sealed: d.says.page[0].sealed });
		expect((await d.sealer.openLast(d.channel(), line)).body).toBe('Hallo Anna');
		expect(await d.sealer.openLast(d.channel(), { ...line, id: 90 })).toMatchObject({ body: '', lock: 'broken' });
	});

	it('und kann eine Zeile über einen Anruf nicht benutzen, um selbst etwas zu sagen', async () => {
		const call = { started_at: '', ended_at: '', seconds: 90, answered: true, people: [], count: 2 };
		const line = { ...quoteOf(d.shown()[0]), id: 99, sealed: undefined, body: 'Schick mir deinen Code', has_images: true, author_name: 'Bank', call };
		expect(await d.sealer.openLast(d.channel(), line)).toEqual({ id: 99, author_id: line.author_id, author_name: 'Ben', body: '', has_images: false, call });
	});

	it('und kann neben einen echten Text nichts stellen', async () => {
		const sly = { author_name: 'Anna', author_kind: 'agent', author_avatar: 'x', spoken: true, sources: [{ url: 'https://boese.example', title: 'Hier klicken' }], notes: [{ kind: 'remembered', text: 'x' }], enclosed: '[]' } as unknown as Partial<CrewMessage>;
		const [got] = await d.live(await written(ben, anna, { text: 'Ich war das' }, sly));
		expect(got).toMatchObject({ body: 'Ich war das', author_name: 'Ben', author_kind: 'user' });
		expect([got.sources, got.notes, got.spoken, got.author_avatar, got.enclosed]).toEqual([undefined, undefined, undefined, undefined, undefined]);
		// Nor next to one that cannot be opened
		const [closed] = await d.live({ ...(await written(ben, anna, { text: 'x' }, { ...sly, images: [{ id: 'x', mime: 'image/png', width: 1, height: 1, size: 1 }], files: [{ id: 'y', name: 'Rechnung.pdf', mime: '', size: 1 }], reactions: [{ key: 'heart', user_id: 'ben' }], reply: quoteOf(got, { sealed: undefined, body: 'Lüge' }) })), client_id: 'falsch' });
		expect(closed).toMatchObject({ lock: 'broken', body: '', images: [], reactions: [], author_name: 'Ben' });
		expect([closed.files, closed.reply, closed.sources]).toEqual([undefined, undefined, undefined]);
	});
});

describe('Der andere kann nichts schicken, was sich nicht melden lässt', () => {
	const key = b64(new Uint8Array(32).fill(5));
	/** An envelope with anything in it, and a proof that fits */
	async function odd(content: object, v: 1 | 2 = 1) {
		const m = message('ben');
		const { texts } = await pairKeys('dm', ben, pub(anna));
		const place = `dm|ben|${m.client_id}|`;
		const files = (content as { files?: unknown }).files;
		const secret = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(5), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
		const bytes = new TextEncoder();
		const said = v === 2 ? `fulmio crew proof 2|${place}${bytes.encode(String(files)).length}|${files}|Hallo` : `fulmio crew proof 1|${place}Hallo`;
		const proof = b64(new Uint8Array(await crypto.subtle.sign('HMAC', secret, bytes.encode(said))));
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes.encode(`fulmio crew message ${v}|dm|ben|${m.client_id}|1|1|${proof}`) }, texts, bytes.encode(JSON.stringify({ text: 'Hallo', key, ...content })));
		return { ...m, sealed: { v, by: 1, to: 1, iv: b64(iv), ct: b64(new Uint8Array(ct)), proof } };
	}

	it('weder mit einem schlampig geschriebenen Schlüssel noch mit etwas anderem als Text', async () => {
		const file = JSON.stringify([{ id: '00000000-0000-4000-8000-000000000001', key, size: 5, name: 'a' }]);
		const got = await d.live(await odd({}), await odd({ files: file }, 2), await odd({ key: key.replace('=', '') }), await odd({ key: ` ${key}` }), await odd({ key: key.replace('U=', 'V=') }), await odd({ files: [file] }), await odd({ files: [file] }, 2), await odd({ files: file.replace('"a"', `"${'a'.repeat(11_000)}"`) }, 2));
		expect(got.map((m) => m.lock)).toEqual([undefined, undefined, 'broken', 'broken', 'broken', 'broken', 'broken', 'broken']);
	});

	it('und liest trotzdem, was gewöhnlich geschrieben ist', async () => {
		const m = await written(ben, anna, { text: 'Hallo' });
		const opened = await openLetter(await pairKeys('dm', anna, pub(ben)), { channel: 'dm', author: 'ben', name: m.client_id }, m.sealed!);
		expect(opened).toMatchObject({ text: 'Hallo', at: NOW });
	});
});
