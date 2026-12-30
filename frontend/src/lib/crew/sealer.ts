import { t } from '@lingui/core/macro';
import { CrewError } from './api';
import type { OwnIdentity, PublicIdentity } from './identity';
import type { Bond, IdentityStore } from './identityStore';
import type { Keyring, PeerKeys } from './keyring';
import { openLine } from './digestLetters';
import { nameOf } from './hue';
import { attach, kindsOf, mimeHint, readEnclosures } from './enclosures';
import { isRecording } from './recording';
import { cleanText, markOf, openLetter, pairKeys, sealLetter, type Envelope, type Letter, type Opened, type PairKeys, type Place } from './sealing';
import { REACTIONS, type CrewChannel, type CrewMessage, type CrewReply, type SealedLine, type StoredFile } from './types';

/**
 * Encrypts and decrypts what goes back and forth between two people. The session hands everything
 * through it that comes from the server or goes there. What cannot be opened stays in its place and
 * says why (`lock`), so that it can be tried again once this device has the keys.
 *
 * Whoever takes over the server decides about every field of every answer. So nothing it says about a
 * conversation makes this device send anything readable once it has seen the keys of the other person
 * (see Bond), and next to a text only stands what the text says itself or what cannot do any harm.
 */

type Room = Pick<CrewChannel, 'id' | 'kind' | 'name' | 'peer_id' | 'sealed'>;

/**
 * What holds in a conversation. `off`: not offered to this account. `none`: it has no keys yet.
 * `waiting`: the other person has none. `locked`: the keys are not on this device. `changed`: the
 * other one has new keys, and nobody has looked at them yet. `withheld`: the server hides them.
 */
export type Secrecy = 'off' | 'none' | 'waiting' | 'locked' | 'changed' | 'withheld' | 'on';

export interface SealerDeps {
	keyring: Pick<Keyring, 'getView' | 'settled' | 'current' | 'peer' | 'lookAgain'>;
	store: Pick<IdentityStore, 'own' | 'pin' | 'bond' | 'bind'>;
	/** Finds what the filter knows in a text, see words.ts */
	filter: () => Promise<(text: string) => string>;
	userId: string;
	userName: string;
}

/** Not on this device, or not before the server answers */
class Closed extends Error {
	constructor(readonly lock: NonNullable<CrewMessage['lock']>) {
		super(lock);
	}
}

const PREVIEW = 160;
const KEYS = Object.keys(REACTIONS);
/** Clocks of devices are wrong at times, and somebody may have been without a connection */
const FAR_OFF_MS = 24 * 60 * 60_000;
const MAX_SEEN = 20_000;

/** What only this device says about a message. From the server it would be a lie. */
const ONLY_HERE = ['enclosed', 'lock', 'extra', 'unsure', 'former', 'late', 'exposed', 'readable', 'written', 'at', 'first', 'held'] as const;

const isFar = (at: number, said: string) => Math.abs(at - Date.parse(said)) > FAR_OFF_MS;

/** As far as the server does not cut it, a quote has to be the same on both sides */
const start = (text: string) => cleanText(text).replace(/\s+/g, ' ').slice(0, PREVIEW - 10);

export function createSealer({ keyring, store, filter, userId, userName }: SealerDeps) {
	/** The own keys on this device, all versions. Asked for again whenever the keyring changes. */
	let own: Promise<OwnIdentity[]> | null = null;
	const pairs = new Map<string, Promise<PairKeys>>();
	/** Every text once, by its name: under another number, or in an older version, it has been handed out again */
	const seen = new Map<string, { id: number; rev: number; at: number }>();
	/** Where newer keys were first in use, by channel */
	const renewed = new Map<string, number>();
	/** Newest version of the keys of the other one that was looked for again, by channel */
	const sought = new Map<string, number>();

	const ownKeys = () => (own ??= store.own(userId).catch(() => []));

	function pair(channel: string, mine: OwnIdentity, theirs: PublicIdentity): Promise<PairKeys> {
		const key = `${channel}|${mine.public}|${theirs.public}`;
		let keys = pairs.get(key);
		if (!keys) pairs.set(key, (keys = pairKeys(channel, mine, theirs)));
		return keys;
	}

	/** Which versions of the own keys and of those of the other one a text needs */
	const sidesOf = (author: string, { by, to }: Pick<Envelope, 'by' | 'to'>) => (author === userId ? [by, to] : [to, by]);

	/** The keys a text was encrypted with. */
	async function keysOf(room: Room, author: string, { by, to }: Envelope): Promise<PairKeys & { unsure: boolean; former: boolean }> {
		const [mine, theirs] = sidesOf(author, { by, to });
		const all = await ownKeys();
		const ours = all.find((o) => o.version === mine);
		if (!ours) throw new Closed(keyring.getView().status === 'ready' ? 'old' : 'device');
		const find = async () => {
			const { keys, agreed } = await keyring.peer(room.id, room.name, room.peer_id ?? (author === userId ? undefined : author)).catch(() => {
				throw new Closed('wait');
			});
			const key = keys.find((k) => k.version === theirs);
			// Whoever has a key of either of the two can write as both of them. So it is the same for the own messages.
			return key && { key, unsure: key.version > agreed, former: theirs < agreed || mine < all[0].version };
		};
		let found = await find();
		if (!found && theirs > (sought.get(room.id) ?? 0)) {
			// Newer ones than those from a moment ago, once for each of them
			sought.set(room.id, theirs);
			keyring.lookAgain(room.id);
			found = await find();
		}
		if (!found) throw new Closed('broken');
		return { ...(await pair(room.id, ours, found.key)), unsure: found.unsure, former: found.former };
	}

	async function openText(room: Room, place: Place, envelope: Envelope): Promise<Opened & { unsure: boolean; former: boolean }> {
		const keys = await keysOf(room, place.author, envelope);
		const opened = await openLetter(keys, place, envelope).catch(() => {
			throw new Closed('broken');
		});
		return { ...opened, unsure: keys.unsure, former: keys.former };
	}

	const lockOf = (error: unknown) => (error instanceof Closed ? error.lock : 'broken');

	/** Text and author are bound together, but only by the id. A name next to it would be up to the server. */
	const authorIn = (room: Room, author: string | undefined, said: string) =>
		author === userId ? userName : room.name && (!room.peer_id || author === room.peer_id) ? room.name : said;

	/** What it says of the message it answers. Undefined if the letter names another one, or if nobody vouches for what is quoted. */
	async function openReply(room: Room, reply: CrewReply | undefined, { answers, quote }: Pick<Letter, 'answers' | 'quote'>, offence: (text: string) => string): Promise<CrewReply | undefined> {
		if (!reply || !answers || reply.client_id !== answers) return undefined;
		const { id, client_id, author_id, has_images, has_files, has_voice, sealed } = reply;
		const known = { id, client_id, author_id, author_name: authorIn(room, author_id, reply.author_name), has_images, has_files, has_voice, sealed };
		if (!sealed) {
			if (quote?.by !== author_id || start(quote?.text ?? '') !== start(reply.body)) return undefined;
			return { ...known, body: start(quote!.text), veiled: offence(quote!.text) !== '' };
		}
		try {
			const { text, files } = await openText(room, { channel: room.id, author: author_id!, name: client_id }, sealed);
			return { ...known, ...(files && kindsOf(readEnclosures(files))), body: text.replace(/\s+/g, ' ').slice(0, PREVIEW), veiled: offence(text) !== '' };
		} catch (error) {
			return { ...known, body: '', lock: lockOf(error) };
		}
	}

	/** Only what the two have put there themselves. Anything else is no reaction. `mark` is what the server calls it, for the next time. */
	async function openReactions(room: Room, message: CrewMessage): Promise<CrewMessage['reactions']> {
		if (message.reactions.length === 0) return [];
		const keys = await keysOf(room, message.author_id, message.sealed!);
		const known = new Map<string, string>();
		for (const user of new Set(message.reactions.map((r) => r.user_id))) {
			for (const key of KEYS) known.set(`${user}|${await markOf(keys, message.client_id, user, key)}`, key);
		}
		return message.reactions.flatMap(({ key, mark = key, user_id }) => {
			const real = known.get(`${user_id}|${mark}`);
			return real ? [{ key: real, mark, user_id }] : [];
		});
	}

	/** Whether it is there for the first time, and not in an older version than before. */
	function isFresh(room: Room, { id, rev, client_id }: CrewMessage, at = 0): boolean {
		const name = `${room.id}|${client_id}`;
		const last = seen.get(name);
		if (last && (last.id !== id || (rev >= last.rev && at < last.at))) return false;
		if (seen.size >= MAX_SEEN) seen.clear();
		if (!last || rev >= last.rev) seen.set(name, { id, rev, at });
		return true;
	}

	async function openOne(room: Room, given: CrewMessage, offence: (text: string) => string): Promise<CrewMessage> {
		const message = { ...given, ...given.held };
		const { id, author_id, author_kind, client_id, rev, created_at, edited_at, deleted, sealed } = message;
		// Whatever else comes along is not from the author
		const bare: CrewMessage = {
			id, channel_id: room.id, author_id, author_kind, client_id, rev, created_at, edited_at, body: '', reactions: [], images: [], sealed,
			author_name: authorIn(room, author_id, message.author_name),
			...(deleted && { deleted })
		};
		if (deleted) return bare;
		if (!sealed) return readable(room, message, bare);
		try {
			if (room.kind !== 'direct') throw new Closed('broken');
			const letter = await openText(room, { channel: room.id, author: author_id, name: client_id }, sealed);
			const { text, answers, files, at, unsure, former } = letter;
			if (!isFresh(room, message, at)) throw new Closed('broken');
			const attached = attach(files === undefined ? [] : readEnclosures(files), message.images, message.files ?? []);
			const reply = await openReply(room, message.reply, letter, offence);
			// Changed or not, both times have to be about right
			const [now, then] = [at, letter.first ?? at];
			const off = then !== undefined && isFar(then, created_at) ? then : now !== undefined && isFar(now, edited_at ?? created_at) ? now : undefined;
			return {
				...bare,
				author_kind: 'user',
				body: text,
				edited_at: edited_at ?? (letter.first !== undefined && at !== undefined ? new Date(at).toISOString() : null),
				at,
				first: letter.first,
				unsure: unsure || undefined,
				former: former || undefined,
				written: off,
				images: attached.images,
				files: attached.files.length > 0 ? attached.files : undefined,
				enclosed: files,
				extra: attached.extra || undefined,
				veiled: [text, ...attached.files.map((file) => file.name)].some((words) => offence(words) !== ''),
				reply,
				reply_gone: (!!answers && !reply) || undefined,
				reactions: await openReactions(room, message)
			};
		} catch (error) {
			const { reply, reactions, images, files } = message;
			const twin = seen.get(`${room.id}|${client_id}`);
			// Two with the same name would get in each other's way in the list
			return { ...bare, client_id: twin && twin.id !== id ? `${client_id}~${id}` : client_id, author_kind: 'user', lock: lockOf(error), held: { client_id, reply, reactions, images, files } };
		}
	}

	/** Came readable. Between two people the names next to it still have to be right. */
	function readable(room: Room, message: CrewMessage, { channel_id, author_name }: CrewMessage): CrewMessage {
		const clean = { ...message };
		for (const field of ONLY_HERE) delete clean[field];
		if (clean.reply?.sealed) Object.assign(clean, { reply: undefined, reply_gone: true });
		return room.kind === 'direct' ? { ...clean, channel_id, author_name } : clean;
	}

	/** Where the encrypted part begins, as this device has seen it. Readable text behind it did not come from the app of the other one. */
	async function begins(channel: string, bond: Bond | null, messages: readonly CrewMessage[]): Promise<number> {
		const before = bond?.first ?? Infinity;
		const first = Math.min(before, ...messages.filter((m) => m.sealed && !m.lock && !m.deleted).map((m) => m.id));
		if (first < before) await store.bind(userId, channel, { first }).catch(() => {});
		return first;
	}

	/** Number of the first message with the keys that count now. One with older keys that comes after it did not come from the two. */
	function renews(channel: string, messages: readonly CrewMessage[], isFormer = (m: CrewMessage) => !!m.former): number {
		const first = Math.min(renewed.get(channel) ?? Infinity, ...messages.filter((m) => m.sealed && !m.lock && !m.deleted && !isFormer(m) && !m.unsure && !m.edited_at).map((m) => m.id));
		if (first < Infinity) renewed.set(channel, first);
		return first;
	}

	const bondOf = (room: Room) => store.bond(userId, room.id).catch(() => null);

	const unreachable = (name: string) => new CrewError(409, t`Die Schlüssel von ${name} sind gerade nicht da. Unverschlüsselt schicken wir das nicht.`);

	async function sealWith(room: Room): Promise<{ mine: OwnIdentity; peer: PeerKeys } | null> {
		// Encrypted once, encrypted for good. What the server says of the conversation later does not count.
		const bond = await bondOf(room);
		const name = nameOf(room.name);
		if (room.kind !== 'direct') {
			if (bond) throw unreachable(name);
			return null;
		}
		const must = !!bond || !!room.sealed;
		await keyring.settled();
		const { status } = keyring.getView();
		const mine = keyring.current();
		if (!mine && !must && (status === 'off' || status === 'none')) return null;
		// It is not known yet what this device has, that sorts itself out
		if (status === 'loading' || status === 'failed') throw new Error(status);
		const find = () => keyring.peer(room.id, room.name, room.peer_id);
		if (!mine) {
			if (!must && (await find()).state === 'missing') return null;
			throw new CrewError(409, t`Gib unter dem Chat erst einmal dein Passwort ein, dann schick es noch einmal.`);
		}
		const peer = await find();
		if (peer.state === 'missing' && !must) return null;
		if (peer.state === 'changed') throw new CrewError(409, t`${name} hat Fulmio neu eingerichtet. Bestätige das erst unter dem Chat, dann schick es noch einmal.`);
		if (peer.state !== 'known') throw unreachable(name);
		return { mine, peer };
	}

	return {
		/** Whether anything in there is for this. Everywhere else messages go their way at once. */
		concerns: (room: Room | undefined, messages: readonly CrewMessage[]) =>
			!!room?.sealed || (room?.kind === 'direct' && keyring.getView().status !== 'off') || messages.some((m) => m.sealed || m.reply?.sealed),

		async open(room: Room, messages: readonly CrewMessage[]): Promise<CrewMessage[]> {
			const offence = messages.some((m) => m.sealed) ? await filter() : () => '';
			// With keys on both sides it is encrypted from now on, even if nothing has been written since
			if (room.kind === 'direct' && room.peer_id && keyring.current()) await keyring.peer(room.id, room.name, room.peer_id).catch(() => {});
			const opened: CrewMessage[] = [];
			// In their order: of two with the same name the first one is the real one
			for (const message of messages) opened.push(await openOne(room, message, offence));
			const bond = await bondOf(room);
			if (!bond && !room.sealed) return opened;
			const [first, renewal] = [await begins(room.id, bond, opened), renews(room.id, opened)];
			return opened.map((m) => {
				if (m.deleted || m.author_kind === 'system') return m;
				if (m.sealed) return m.former && m.id > renewal ? { ...m, late: true } : m;
				return { ...m, readable: true, ...(m.id > first && { exposed: true }) };
			});
		},

		/** Those that have to be opened once more: what could not be read, and what says something about keys that is not true any more. */
		async outdated(room: Room, messages: readonly CrewMessage[]): Promise<CrewMessage[]> {
			const [bond, own] = [await bondOf(room), await ownKeys()];
			const peer = room.kind === 'direct' && own.length > 0 ? await keyring.peer(room.id, room.name, room.peer_id).catch(() => null) : null;
			const isFormer = ({ author_id, sealed }: CrewMessage) => {
				if (!sealed || !peer) return false;
				const [mine, theirs] = sidesOf(author_id, sealed);
				return mine < own[0].version || theirs < peer.agreed;
			};
			// Copies from this device have not come through here yet
			if (peer) renews(room.id, messages, isFormer);
			const must = room.kind === 'direct' && (!!bond || !!room.sealed || !!peer?.identity);
			return messages.filter((m) => m.lock || m.unsure || m.reply?.lock || (m.sealed ? !m.former && isFormer(m) : must && !m.readable && !m.deleted && m.author_kind !== 'system'));
		},

		/**
		 * What was said last, for the list of conversations. It can only say less than the conversation itself:
		 * whatever does not fit together stands there as encrypted.
		 */
		async openLast(room: Room, line: CrewReply): Promise<CrewReply> {
			const broken: CrewReply = { ...line, body: '', lock: 'broken' };
			const twin = line.sealed && seen.get(`${room.id}|${line.client_id}`);
			if (twin && twin.id !== line.id) return broken;
			const find = () => openLine(store, room, line, { id: userId, name: userName }, filter).catch(() => broken);
			const found = await find();
			if (found.lock !== 'device' || !keyring.current()) return found;
			// A conversation this device has never opened. From then on it knows the keys.
			await keyring.peer(room.id, room.name, room.peer_id).catch(() => {});
			return find();
		},

		/** A line of the search, with the names of its files. Null if it cannot be read here. */
		async openLine(room: Room, line: SealedLine): Promise<{ text: string; names: string[]; author: string } | null> {
			try {
				const { text, files } = await openText(room, { channel: room.id, author: line.author_id, name: line.client_id }, line.sealed);
				// Voice messages all have the same name, that is nothing to find
				return { text, author: authorIn(room, line.author_id, line.author_name), names: files ? readEnclosures(files).flatMap((e) => (e.name && !isRecording(e) ? [e.name] : [])) : [] };
			} catch {
				return null;
			}
		},

		/** An attachment in a list: what it is stands in the text it came with. */
		async openStored(room: Room, file: StoredFile): Promise<StoredFile> {
			if (!file.sealed) return file;
			try {
				const { text, files } = await openText(room, { channel: file.channel_id, author: file.author_id!, name: file.client_id! }, file.letter!);
				const found = readEnclosures(files!).find((e) => e.id === file.id);
				if (!found) throw new Closed('broken');
				const { key, name = '', width = 0, height = 0, length_ms, wave } = found;
				return { ...file, key, name, mime: mimeHint(name), width, height, length_ms, wave, wordless: text === '' };
			} catch (error) {
				return { ...file, lock: lockOf(error) };
			}
		},

		/** Whether what goes out there now is encrypted. Fails like seal(). */
		closes: async (room: Room): Promise<boolean> => !!(await sealWith(room)),

		/** Null where text goes out the way it is. Fails with a sentence if it must not go out at all. */
		async seal(room: Room, name: string, letter: Letter): Promise<Envelope | null> {
			const between = await sealWith(room);
			if (!between) return null;
			const { mine, peer } = between;
			const keys = await pair(room.id, mine, peer.identity!);
			return sealLetter(keys, { channel: room.id, author: userId, name }, { by: mine.version, to: peer.identity!.version }, { at: Date.now(), ...letter });
		},

		/** What a reaction is called for the server */
		async mark(room: Room, message: CrewMessage, reaction: string): Promise<string> {
			if (!message.sealed) return reaction;
			return markOf(await keysOf(room, message.author_id, message.sealed), message.client_id, userId, reaction);
		},

		/** For a report: the text with what it says about its attachments, and what proves both. Null if there is nothing to prove. */
		async reveal(room: Room, message: CrewMessage): Promise<{ text: string; key: string; files?: string } | null> {
			if (!message.sealed) return null;
			const { text, key, files } = await openText(room, { channel: room.id, author: message.author_id, name: message.client_id }, message.sealed);
			return { text, key, files };
		},

		/** Whatever is known of the own keys may be old */
		forget() {
			own = null;
		},

		async secrecy(room: Room): Promise<Secrecy> {
			const { status } = keyring.getView();
			const bond = await bondOf(room);
			if (room.kind !== 'direct') return bond ? 'withheld' : 'off';
			const must = !!bond || !!room.sealed;
			if (status === 'off' && !must) return 'off';
			// Nobody is left to write to, what is there stays as it is
			if (!room.peer_id) return must ? 'on' : 'off';
			if (status === 'none' && !must) return 'none';
			const { state } = await keyring.peer(room.id, room.name, room.peer_id);
			if (status !== 'ready') return must || state !== 'missing' ? 'locked' : 'waiting';
			if (state === 'missing') return must ? 'withheld' : 'waiting';
			return state === 'known' ? 'on' : state;
		}
	};
}

export type Sealer = ReturnType<typeof createSealer>;
