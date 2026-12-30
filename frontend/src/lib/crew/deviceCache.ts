import { cacheKey } from '../native/shell';
import { ACCOUNT_PAGE_CACHES, holdsSession } from '../pwa/accountData';
import type { KeptLines } from './lines';
import { tailOf, type ChannelLog } from './log';
import type { WordList } from './offence';
import type { Take } from './recording';
import type { CrewFile, CrewState } from './types';

/**
 * What this device keeps of Crew, so that a channel is there before the server answers: the
 * list, the last messages of each channel, its images and voice messages, and what is not sent yet.
 * Signing out clears all of it (ACCOUNT_PAGE_CACHES), losing a channel clears that channel.
 */

const PATH = '/__crew/';
const PREFIX = cacheKey(PATH);
const STATE = `${PREFIX}state`;
const LINES = `${PREFIX}lines`;
const OUTBOX = `${PREFIX}outbox`;
const TAKES = `${PREFIX}takes`;
const UNHEARD = `${PREFIX}unheard`;
const WORDS = `${PREFIX}words`;
const channelKey = (id: string) => `${PREFIX}channel/${id}`;
/**
 * Encrypted ones also go by their key. The server decides about the numbers, it could otherwise give
 * a new picture that of an old one, and this device would show the old one.
 */
const imageKey = (channel: string, { id, key }: Attachment) => `${PREFIX}image/${channel}/${id}${key ? `?key=${encodeURIComponent(key)}` : ''}`;
const recordingKey = (id: string) => `${PREFIX}recording/${id}`;

type Attachment = Pick<CrewFile, 'id' | 'key'>;

async function store(): Promise<Cache | null> {
	try {
		// Missing outside a secure context, throws in Safari when storage is blocked
		return typeof caches === 'undefined' ? null : await caches.open(ACCOUNT_PAGE_CACHES.crew);
	} catch {
		return null;
	}
}

async function read<T>(key: string): Promise<T | null> {
	try {
		const hit = await (await store())?.match(key);
		return hit ? ((await hit.json()) as T) : null;
	} catch {
		return null;
	}
}

async function write(key: string, value: unknown): Promise<void> {
	if (!holdsSession()) return;
	try {
		await (await store())?.put(key, new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } }));
	} catch {
		// A full device only means that the next start waits for the server
	}
}

/** Raised with the format of what is stored, older copies are ignored. */
const VERSION = 4;

interface Stored<T> {
	v: number;
	user: string;
	data: T;
}

async function readOwn<T>(key: string, user: string): Promise<T | null> {
	const stored = await read<Stored<T>>(key);
	return stored?.v === VERSION && stored.user === user ? stored.data : null;
}

async function readBlob(key: string): Promise<Blob | null> {
	try {
		return (await (await (await store())?.match(key))?.blob()) ?? null;
	} catch {
		return null;
	}
}

async function writeBlob(key: string, blob: Blob): Promise<void> {
	if (!holdsSession()) return;
	try {
		await (await store())?.put(key, new Response(blob, { headers: { 'Content-Type': blob.type } }));
	} catch {}
}

export const deviceCache = {
	state: (user: string) => readOwn<CrewState>(STATE, user),
	saveState: (user: string, data: CrewState) => write(STATE, { v: VERSION, user, data }),
	log: (user: string, channel: string) => readOwn<ChannelLog>(channelKey(channel), user),
	async saveLog(user: string, channel: string, log: ChannelLog): Promise<void> {
		const data = tailOf(log);
		if (data) await write(channelKey(channel), { v: VERSION, user, data });
	},
	/** The last message of every conversation between two people */
	lines: (user: string) => readOwn<KeptLines>(LINES, user),
	saveLines: (user: string, data: KeptLines) => write(LINES, { v: VERSION, user, data }),
	outbox: <T>(user: string) => readOwn<T>(OUTBOX, user),
	saveOutbox: (user: string, data: unknown) => write(OUTBOX, { v: VERSION, user, data }),
	/** Voice messages somebody has recorded and not sent. The sound lies next to them until it is sent or thrown away: a file can be chosen again, this would be gone. */
	takes: (user: string) => readOwn<Omit<Take, 'blob'>[]>(TAKES, user),
	saveTakes: (user: string, takes: readonly Take[]) => write(TAKES, { v: VERSION, user, data: takes.map(({ blob: _, ...take }) => take) }),
	recording: (id: string) => readBlob(recordingKey(id)),
	saveRecording: (id: string, blob: Blob) => writeBlob(recordingKey(id), blob),
	async dropRecording(id: string): Promise<void> {
		try {
			await (await store())?.delete(recordingKey(id));
		} catch {}
	},
	/** Voice messages this device has shown and nobody has played */
	unheard: (user: string) => readOwn<number[]>(UNHEARD, user),
	saveUnheard: (user: string, data: readonly number[]) => write(UNHEARD, { v: VERSION, user, data }),
	/** The words of the filter, the same for everybody */
	words: () => read<WordList>(WORDS),
	saveWords: (data: WordList) => write(WORDS, data),
	/** Pictures of agents belong to no channel, their name is their content */
	avatar: (id: string) => deviceCache.image('avatars', { id }),
	saveAvatar: (id: string, blob: Blob) => deviceCache.saveImage('avatars', { id }, blob),
	/** Pictures and voice messages, each by the id of its attachment */
	image: (channel: string, file: Attachment) => readBlob(imageKey(channel, file)),
	saveImage: (channel: string, file: Attachment, blob: Blob) => writeBlob(imageKey(channel, file), blob),
	/** What is deleted on the server does not stay here either. */
	async dropImages(channel: string, ids: readonly string[]): Promise<void> {
		try {
			const cache = await store();
			for (const id of ids) await cache?.delete(imageKey(channel, { id }), { ignoreSearch: true });
		} catch {}
	},
	/** Nothing stays of a channel this account may not read any more. */
	async drop(channel: string): Promise<void> {
		try {
			const cache = await store();
			if (!cache) return;
			await cache.delete(channelKey(channel));
			for (const entry of await cache.keys()) {
				if (new URL(entry.url).pathname.startsWith(`${PATH}image/${channel}/`)) await cache.delete(entry);
			}
		} catch {}
	}
};

export type DeviceCache = typeof deviceCache;
