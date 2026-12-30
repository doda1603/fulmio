// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrewError } from './api';
import { createIdentity, type OwnIdentity, type PublicIdentity } from './identity';
import type { Pin } from './identityStore';
import { createKeyring } from './keyring';
import { createSealer } from './sealer';
import type { Envelope } from './sealing';
import type { CrewMessage, CrewReply } from './types';

const room = { id: 'c1', kind: 'direct' as const, name: 'Ben', sealed: true };
const offends = async () => (text: string) => (text.includes('Fiesling') ? 'Fiesling' : '');

/** A server between two people, and it may lie */
function world() {
	const published = new Map<string, PublicIdentity[]>();
	function device(user: string, peer: string, keys: OwnIdentity[]) {
		const pins = new Map<string, Pin>();
		const since = new Map<string, number>();
		const own = [...keys];
		const store = {
			own: async () => own,
			saveOwn: async () => {},
			pin: async (_: string, other: string) => pins.get(other) ?? null,
			savePin: async (_: string, other: string, pin: Pin) => void pins.set(other, pin),
			since: async (_: string, channel: string) => since.get(channel) ?? null,
			saveSince: async (_: string, channel: string, id: number) => void since.set(channel, id)
		};
		const api = {
			get: async () => ({ identity: (published.get(user)?.[0] ?? null) as never, pass_until: null }),
			peer: vi.fn(async () => ({ user: peer, identities: published.get(peer) ?? [] })),
			put: vi.fn(), putRecovery: vi.fn(), putPass: vi.fn(), dropPass: vi.fn(), claimPass: vi.fn()
		};
		const keyring = createKeyring({ api, store, userId: user });
		const make = () => createSealer({ keyring, store, filter: offends, userId: user });
		return { own, keyring, api, make, sealer: make(), start: async () => (keyring.offer(true), await keyring.settled()) };
	}
	return { published, device };
}

let count = 0;
const messageOf = (author: string, sealed: Envelope | undefined, more: Partial<CrewMessage> = {}): CrewMessage => ({
	id: ++count, channel_id: 'c1', author_id: author, author_name: author, author_kind: 'user', client_id: `m${count}`, body: sealed ? 'Bitte lade die App neu' : 'offen', rev: count, created_at: '', edited_at: null, reactions: [], images: [], sealed, ...more
});

describe('zwischen zweien', () => {
	let w: ReturnType<typeof world>;
	let anna: ReturnType<ReturnType<typeof world>['device']>;
	let ben: ReturnType<ReturnType<typeof world>['device']>;
	const keysOf = async (user: string, version = 1) => {
		const { own } = await createIdentity(user, version, 1000);
		w.published.set(user, [{ user, version, public: own.public }, ...(w.published.get(user) ?? [])]);
		return own;
	};
	/** What the server hands on after Anna has written */
	async function write(text: string, more: Partial<CrewMessage> = {}, answers?: string): Promise<CrewMessage> {
		const message = messageOf('anna', undefined, more);
		return { ...message, body: 'Bitte lade die App neu', sealed: (await anna.sealer.seal(room, message.client_id, text, answers))! };
	}
	const read = async (...messages: CrewMessage[]) => ben.sealer.open(room, messages);

	beforeEach(async () => {
		count = 0;
		w = world();
		anna = w.device('anna', 'ben', [await keysOf('anna')]);
		ben = w.device('ben', 'anna', [await keysOf('ben')]);
		await Promise.all([anna.start(), ben.start()]);
	});

	it('kommt der Text an, und nur der Umschlag geht hinaus', async () => {
		const message = await write('Hallo Ben');
		expect(JSON.stringify(message)).not.toContain('Hallo');
		const [got] = await read(message);
		expect(got).toMatchObject({ body: 'Hallo Ben', veiled: false });
		expect(got.lock).toBeUndefined();
		expect((await anna.sealer.open(room, [message]))[0].body).toBe('Hallo Ben');
	});

	it('findet der Filter auf dem Gerät, was der Server nicht mehr sieht', async () => {
		expect((await read(await write('Du Fiesling')))[0].veiled).toBe(true);
	});

	describe('ein Server, der lügt', () => {
		it('kann Nachrichten weder vertauschen noch jemand anderem geben', async () => {
			const [one, two] = [await write('Ja'), await write('Nein')];
			const [a, b, c] = await read({ ...one, sealed: two.sealed }, { ...one, author_id: 'ben' }, { ...one, client_id: 'm99' });
			expect([a, b, c].map((m) => [m.lock, m.body])).toEqual([['broken', ''], ['broken', ''], ['broken', '']]);
		});

		it('kann eine Antwort nicht unter eine andere Frage hängen', async () => {
			const quote = (m: CrewMessage): CrewReply => ({ id: m.id, client_id: m.client_id, author_id: m.author_id, author_name: m.author_name, body: 'Bitte lade die App neu', has_images: false, sealed: m.sealed });
			const [dinner, wedding] = [await write('Essen wir um acht?'), await write('Heiraten wir?')];
			const yes = await write('Ja', { reply: quote(dinner) }, dinner.client_id);
			const [right, wrong, silent, invented] = await read(yes, { ...yes, reply: quote(wedding) }, { ...yes, reply: undefined }, { ...(await write('Ja')), reply: quote(wedding) });
			expect(right.reply?.body).toBe('Essen wir um acht?');
			expect([wrong.reply, wrong.reply_gone]).toEqual([undefined, true]);
			expect([silent.reply, silent.reply_gone]).toEqual([undefined, true]);
			expect([invented.reply, invented.reply_gone]).toEqual([undefined, undefined]);
		});

		it('kann keine Reaktionen erfinden, verschieben oder lesen', async () => {
			const [one, two] = [await write('Kommst du?'), await write('Bist du sicher?')];
			const mark = await ben.sealer.mark(room, one, 'heart');
			expect(mark).not.toContain('heart');
			const [a, b] = await anna.sealer.open(room, [
				{ ...one, reactions: [{ key: mark, user_id: 'ben' }, { key: mark, user_id: 'anna' }, { key: 'heart', user_id: 'ben' }, { key: '0123456789abcdef', user_id: 'ben' }] },
				{ ...two, reactions: [{ key: mark, user_id: 'ben' }] }
			]);
			expect(a.reactions).toEqual([{ key: 'heart', user_id: 'ben' }]);
			expect(b.reactions).toEqual([]);
		});

		it('fällt auf, wenn er nach dem Umschalten etwas Lesbares einschiebt', async () => {
			const early = messageOf('anna', undefined);
			const first = await write('Ab hier verschlüsselt');
			const [slipped, line] = [messageOf('anna', undefined), messageOf('anna', undefined, { author_kind: 'system', body: 'keep:30' })];
			const got = await read(early, first, slipped, line);
			expect(got.map((m) => !!m.exposed)).toEqual([false, false, true, false]);
			// Also when it comes alone, and after the page was loaded anew
			expect((await read(messageOf('anna', undefined)))[0].exposed).toBe(true);
			expect((await ben.make().open(room, [messageOf('anna', undefined)]))[0].exposed).toBe(true);
			expect((await read(early))[0].exposed).toBeUndefined();
		});

		it('bekommt nie etwas Unverschlüsseltes, auch wenn er die Schlüssel verschweigt', async () => {
			await write('Hallo');
			w.published.set('ben', []);
			await anna.keyring.refresh();
			await expect(anna.sealer.seal({ ...room, sealed: false }, 'm', 'geheim')).rejects.toBeInstanceOf(CrewError);
			expect(await anna.sealer.secrecy({ ...room, peer_id: 'ben' })).toBe('withheld');
		});

		it('kann keinen fremden Schlüssel unterschieben, ohne dass jemand gefragt wird', async () => {
			await write('Hallo');
			const eva = (await createIdentity('ben', 2, 1000)).own;
			w.published.set('ben', [{ user: 'ben', version: 2, public: eva.public }, ...w.published.get('ben')!]);
			await anna.keyring.refresh();
			await expect(anna.sealer.seal(room, 'm', 'geheim')).rejects.toBeInstanceOf(CrewError);
			expect(await anna.sealer.secrecy({ ...room, peer_id: 'ben' })).toBe('changed');
			await anna.keyring.accept(await anna.keyring.peer('c1'), false);
			expect(await anna.sealer.seal(room, 'm', 'geheim')).toMatchObject({ by: 1, to: 2 });
		});
	});

	it('bleibt ohne Schlüssel auf einer Seite alles, wie es ist', async () => {
		const open = { ...room, sealed: false, peer_id: 'ben' };
		w.published.delete('ben');
		expect(await anna.sealer.seal(open, 'm', 'Hallo')).toBeNull();
		expect(await anna.sealer.secrecy(open)).toBe('waiting');
		const carla = w.device('carla', 'ben', []);
		expect(await carla.sealer.seal(open, 'm', 'Hallo')).toBeNull();
		expect(await carla.sealer.secrecy(open)).toBe('off');
		await carla.start();
		expect(await carla.sealer.secrecy(open)).toBe('none');
		expect(await anna.sealer.seal({ ...room, kind: 'text' as never }, 'm', 'Hallo')).toBeNull();
	});

	it('sagt auf einem Gerät ohne Schlüssel, warum, und liest es danach', async () => {
		const message = await write('Hallo Ben');
		const phone = w.device('ben', 'anna', []);
		await phone.start();
		const [closed] = await phone.sealer.open(room, [message]);
		expect(closed).toMatchObject({ body: '', lock: 'device', sealed: message.sealed });
		await expect(phone.sealer.seal(room, 'm', 'geheim')).rejects.toBeInstanceOf(CrewError);
		expect(await phone.sealer.secrecy({ ...room, peer_id: 'anna' })).toBe('locked');
		phone.own.push(...ben.own);
		phone.sealer.forget();
		expect((await phone.sealer.open(room, [closed]))[0]).toMatchObject({ body: 'Hallo Ben', lock: undefined });
	});

	it('liest nach neuen Schlüsseln das Alte weiter, ein neues Gerät nicht', async () => {
		const old = await write('von früher');
		const newer = await keysOf('ben', 2);
		await anna.keyring.refresh();
		await anna.keyring.accept(await anna.keyring.peer('c1'), false);
		const fresh = await write('von heute');
		// Ben's phone had the old ones, his new Mac never did
		const mac = w.device('ben', 'anna', [newer]);
		await mac.start();
		expect((await mac.sealer.open(room, [old, fresh])).map((m) => m.body || m.lock)).toEqual(['old', 'von heute']);
		ben.own.unshift(newer);
		ben.sealer.forget();
		await ben.keyring.refresh();
		expect((await read(old, fresh)).map((m) => m.body)).toEqual(['von früher', 'von heute']);
	});

	it('kennzeichnet, was mit neuen Schlüsseln kam, bis jemand sie angesehen hat', async () => {
		const known = await write('eins');
		await read(known);
		anna.own.unshift(await keysOf('anna', 2));
		anna.sealer.forget();
		await Promise.all([anna.keyring.refresh(), ben.keyring.refresh()]);
		const message = await write('zwei');
		expect((await read(known, message)).map((m) => [m.body, !!m.unsure])).toEqual([['eins', false], ['zwei', true]]);
		// Her own device needs no doubt about herself
		expect((await anna.sealer.open(room, [message]))[0].unsure).toBeUndefined();
		await ben.keyring.accept(await ben.keyring.peer('c1'), false);
		expect((await read(message))[0].unsure).toBeUndefined();
	});

	it('fragt nach neueren Schlüsseln, bevor es etwas für beschädigt hält', async () => {
		await read(await write('eins'));
		const again = await keysOf('anna', 2);
		anna.own.unshift(again);
		anna.sealer.forget();
		await anna.keyring.refresh();
		const message = await write('zwei');
		expect(message.sealed).toMatchObject({ by: 2 });
		// Nobody has told Ben yet
		expect((await read(message))[0].body).toBe('zwei');
		const asked = ben.api.peer.mock.calls.length;
		const [lost] = await read({ ...message, sealed: { ...message.sealed!, by: 3 } }, { ...message, sealed: { ...message.sealed!, by: 3 } });
		expect(lost.lock).toBe('broken');
		expect(ben.api.peer.mock.calls.length - asked).toBe(1);
	});

	it('gibt für eine Meldung genau Text und Beleg heraus', async () => {
		const message = await write('Du Fiesling');
		expect(await ben.sealer.reveal(room, message)).toEqual({ text: 'Du Fiesling', key: expect.any(String) });
		expect(await ben.sealer.reveal(room, messageOf('anna', undefined))).toBeNull();
	});

	it('wartet ohne Verbindung, statt etwas für beschädigt zu halten', async () => {
		const message = await write('Hallo');
		ben.api.peer.mockRejectedValue(new TypeError('Failed to fetch'));
		const [waiting] = await read(message);
		expect(waiting.lock).toBe('wait');
		ben.api.peer.mockResolvedValue({ user: 'anna', identities: w.published.get('anna')! });
		expect((await read(waiting))[0].body).toBe('Hallo');
	});
});
