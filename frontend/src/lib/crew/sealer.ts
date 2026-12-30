import { t } from '@lingui/core/macro';
import { CrewError } from './api';
import type { OwnIdentity, PublicIdentity } from './identity';
import type { IdentityStore } from './identityStore';
import type { Keyring, PeerKeys } from './keyring';
import { nameOf } from './hue';
import { attach, kindsOf, mimeHint, readEnclosures } from './enclosures';
import { isRecording } from './recording';
import { markOf, openLetter, pairKeys, sealLetter, type Envelope, type Letter, type Opened, type PairKeys, type Place } from './sealing';
import { REACTIONS, type CrewChannel, type CrewMessage, type CrewReply, type SealedLine, type StoredFile } from './types';

/**
 * Encrypts and decrypts what goes back and forth between two people. The session hands everything
 * through it that comes from the server or goes there. What cannot be opened stays in its place and
 * says why (`lock`), so that it can be tried again once this device has the keys.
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
	store: Pick<IdentityStore, 'own' | 'since' | 'saveSince'>;
	/** Finds what the filter knows in a text, see words.ts */
	filter: () => Promise<(text: string) => string>;
	userId: string;
}

/** Not on this device, or not before the server answers */
class Closed extends Error {
	constructor(readonly lock: NonNullable<CrewMessage['lock']>) {
		super(lock);
	}
}

const PREVIEW = 160;
const KEYS = Object.keys(REACTIONS);

export function createSealer({ keyring, store, filter, userId }: SealerDeps) {
	/** The own keys on this device, all versions. Asked for again whenever the keyring changes. */
	let own: Promise<OwnIdentity[]> | null = null;
	const pairs = new Map<string, Promise<PairKeys>>();
	const sinces = new Map<string, Promise<number | null>>();
	/** Newest version of the keys of the other one that was looked for again, by channel */
	const sought = new Map<string, number>();

	const ownKeys = () => (own ??= store.own(userId).catch(() => []));

	function pair(channel: string, mine: OwnIdentity, theirs: PublicIdentity): Promise<PairKeys> {
		const key = `${channel}|${mine.public}|${theirs.public}`;
		let keys = pairs.get(key);
		if (!keys) pairs.set(key, (keys = pairKeys(channel, mine, theirs)));
		return keys;
	}

	/** The keys a text was encrypted with. */
	async function keysOf(room: Room, author: string, { by, to }: Envelope): Promise<PairKeys & { unsure: boolean }> {
		const [mine, theirs] = author === userId ? [by, to] : [to, by];
		const ours = (await ownKeys()).find((o) => o.version === mine);
		if (!ours) throw new Closed(keyring.getView().status === 'ready' ? 'old' : 'device');
		const find = async () => {
			const { keys, agreed } = await keyring.peer(room.id, room.peer_id ?? (author === userId ? undefined : author)).catch(() => {
				throw new Closed('wait');
			});
			const key = keys.find((k) => k.version === theirs);
			return key && { key, unsure: key.version > agreed };
		};
		let found = await find();
		if (!found && theirs > (sought.get(room.id) ?? 0)) {
			// Newer ones than those from a moment ago, once for each of them
			sought.set(room.id, theirs);
			keyring.lookAgain(room.id);
			found = await find();
		}
		if (!found) throw new Closed('broken');
		return { ...(await pair(room.id, ours, found.key)), unsure: found.unsure };
	}

	async function openText(room: Room, place: Place, envelope: Envelope): Promise<Opened & { unsure: boolean }> {
		const keys = await keysOf(room, place.author, envelope);
		const opened = await openLetter(keys, place, envelope).catch(() => {
			throw new Closed('broken');
		});
		return { ...opened, unsure: keys.unsure };
	}

	const lockOf = (error: unknown) => (error instanceof Closed ? error.lock : 'broken');

	async function openReply(room: Room, reply: CrewReply, offence: (text: string) => string): Promise<CrewReply> {
		if (!reply.sealed) return reply;
		try {
			const { text, files } = await openText(room, { channel: room.id, author: reply.author_id!, name: reply.client_id! }, reply.sealed);
			return { ...reply, ...(files && kindsOf(readEnclosures(files))), lock: undefined, body: text.replace(/\s+/g, ' ').slice(0, PREVIEW), veiled: offence(text) !== '' };
		} catch (error) {
			return { ...reply, body: '', lock: lockOf(error) };
		}
	}

	/** Only what the two have put there themselves. Anything else is no reaction. */
	async function openReactions(room: Room, message: CrewMessage): Promise<CrewMessage['reactions']> {
		if (message.reactions.length === 0) return [];
		const keys = await keysOf(room, message.author_id, message.sealed!);
		const known = new Map<string, string>();
		for (const user of new Set(message.reactions.map((r) => r.user_id))) {
			for (const key of KEYS) known.set(`${user}|${await markOf(keys, message.client_id, user, key)}`, key);
		}
		return message.reactions.flatMap(({ key, user_id }) => {
			const real = known.get(`${user_id}|${key}`);
			return real ? [{ key: real, user_id }] : [];
		});
	}

	async function openOne(room: Room, message: CrewMessage, offence: (text: string) => string): Promise<CrewMessage> {
		const { sealed } = message;
		const reply = message.reply && (await openReply(room, message.reply, offence));
		if (!sealed || message.deleted) return reply ? { ...message, reply } : message;
		try {
			const { text, answers, files, unsure } = await openText(room, { channel: room.id, author: message.author_id, name: message.client_id }, sealed);
			// The server cannot hang a "Ja" below another question
			const right = !!reply && reply.client_id === answers;
			const attached = attach(files === undefined ? [] : readEnclosures(files), message.images, message.files ?? []);
			return {
				...message,
				lock: undefined,
				unsure: (unsure && message.author_id !== userId) || undefined,
				body: text,
				images: attached.images,
				files: attached.files.length > 0 ? attached.files : undefined,
				enclosed: files,
				extra: attached.extra || undefined,
				veiled: [text, ...attached.files.map((file) => file.name)].some((words) => offence(words) !== ''),
				reply: right ? reply : undefined,
				reply_gone: (!!answers && !right) || undefined,
				reactions: await openReactions(room, message)
			};
		} catch (error) {
			return { ...message, body: '', reactions: [], reply, lock: lockOf(error) };
		}
	}

	const sinceOf = (channel: string) => {
		let since = sinces.get(channel);
		if (!since) sinces.set(channel, (since = store.since(userId, channel).catch(() => null)));
		return since;
	};

	/** Where the encrypted part begins, as this device has seen it. Readable text behind it did not come from the app of the other one. */
	async function begins(channel: string, messages: readonly CrewMessage[]): Promise<number> {
		const before = (await sinceOf(channel)) ?? Infinity;
		const first = Math.min(before, ...messages.filter((m) => m.sealed && !m.lock && !m.deleted).map((m) => m.id));
		if (first < before) {
			sinces.set(channel, Promise.resolve(first));
			await store.saveSince(userId, channel, first).catch(() => {});
		}
		return first;
	}

	async function sealWith(room: Room): Promise<{ mine: OwnIdentity; peer: PeerKeys } | null> {
		await keyring.settled();
		const { status } = keyring.getView();
		const mine = keyring.current();
		const name = nameOf(room.name);
		if (!mine && !room.sealed && (status === 'off' || status === 'none')) return null;
		// It is not known yet what this device has, that sorts itself out
		if (status === 'loading' || status === 'failed') throw new Error(status);
		if (!mine) {
			if (!room.sealed && (await keyring.peer(room.id, room.peer_id)).state === 'missing') return null;
			throw new CrewError(409, t`Dieses Gerät braucht erst deine Schlüssel. Öffne sie unter „Verschlüsselung“.`);
		}
		const peer = await keyring.peer(room.id, room.peer_id);
		if (peer.state === 'missing' && !room.sealed) return null;
		if (peer.state === 'changed') throw new CrewError(409, t`${name} hat neue Schlüssel. Sieh sie dir erst an, dann schick es noch einmal.`);
		if (peer.state !== 'known') throw new CrewError(409, t`Die Schlüssel von ${name} sind gerade nicht da. Unverschlüsselt schicken wir das nicht.`);
		return { mine, peer };
	}

	return {
		/** Whether anything in there is for this. Everywhere else messages go their way at once. */
		concerns: (room: Room | undefined, messages: readonly CrewMessage[]) => !!room?.sealed || messages.some((m) => m.sealed || m.reply?.sealed),

		async open(room: Room, messages: readonly CrewMessage[]): Promise<CrewMessage[]> {
			const offence = await filter();
			const opened = await Promise.all(messages.map((message) => openOne(room, message, offence)));
			const first = await begins(room.id, opened);
			return opened.map((m) => (!m.sealed && !m.deleted && m.author_kind !== 'system' && m.id > first ? { ...m, exposed: true } : m));
		},

		/** A line of the search, with the names of its files. Null if it cannot be read here. */
		async openLine(room: Room, line: SealedLine): Promise<{ text: string; names: string[] } | null> {
			try {
				const { text, files } = await openText(room, { channel: room.id, author: line.author_id, name: line.client_id }, line.sealed);
				// Voice messages all have the same name, that is nothing to find
				return { text, names: files ? readEnclosures(files).flatMap((e) => (e.name && !isRecording(e) ? [e.name] : [])) : [] };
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
		closes: async (room: Room): Promise<boolean> => room.kind === 'direct' && !!(await sealWith(room)),

		/** Null where text goes out the way it is. Fails with a sentence if it must not go out at all. */
		async seal(room: Room, name: string, { text, answers, files }: Letter): Promise<Envelope | null> {
			if (room.kind !== 'direct') return null;
			const between = await sealWith(room);
			if (!between) return null;
			const { mine, peer } = between;
			const keys = await pair(room.id, mine, peer.identity!);
			return sealLetter(keys, { channel: room.id, author: userId, name }, { by: mine.version, to: peer.identity!.version }, { text, answers, files });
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
			if (room.kind !== 'direct' || (status === 'off' && !room.sealed)) return 'off';
			// Nobody is left to write to, what is there stays as it is
			if (!room.peer_id) return room.sealed ? 'on' : 'off';
			if (status === 'none') return 'none';
			const { state } = await keyring.peer(room.id, room.peer_id);
			if (status !== 'ready') return room.sealed || state !== 'missing' ? 'locked' : 'waiting';
			if (state === 'missing') return room.sealed ? 'withheld' : 'waiting';
			return state === 'known' ? 'on' : state;
		}
	};
}

export type Sealer = ReturnType<typeof createSealer>;
