import { cacheKey } from '../native/shell';
import { ACCOUNT_PAGE_CACHES } from '../pwa/accountData';
import { tailOf, type ChannelLog } from './log';
import type { CrewState } from './types';

/**
 * What this device keeps of Crew, so that a channel is there before the server answers: the
 * list, the last messages of each channel, its images and messages that are not sent yet.
 * Signing out clears all of it (ACCOUNT_PAGE_CACHES), losing a channel clears that channel.
 */

const PATH = '/__crew/';
const PREFIX = cacheKey(PATH);
const STATE = `${PREFIX}state`;
const OUTBOX = `${PREFIX}outbox`;
const channelKey = (id: string) => `${PREFIX}channel/${id}`;
const imageKey = (channel: string, id: string) => `${PREFIX}image/${channel}/${id}`;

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

export const deviceCache = {
	state: (user: string) => readOwn<CrewState>(STATE, user),
	saveState: (user: string, data: CrewState) => write(STATE, { v: VERSION, user, data }),
	log: (user: string, channel: string) => readOwn<ChannelLog>(channelKey(channel), user),
	async saveLog(user: string, channel: string, log: ChannelLog): Promise<void> {
		const data = tailOf(log);
		if (data) await write(channelKey(channel), { v: VERSION, user, data });
	},
	outbox: <T>(user: string) => readOwn<T>(OUTBOX, user),
	saveOutbox: (user: string, data: unknown) => write(OUTBOX, { v: VERSION, user, data }),
	/** Pictures of agents belong to no channel, their name is their content */
	avatar: (id: string) => deviceCache.image('avatars', id),
	saveAvatar: (id: string, blob: Blob) => deviceCache.saveImage('avatars', id, blob),
	async image(channel: string, id: string): Promise<Blob | null> {
		try {
			return (await (await (await store())?.match(imageKey(channel, id)))?.blob()) ?? null;
		} catch {
			return null;
		}
	},
	async saveImage(channel: string, id: string, blob: Blob): Promise<void> {
		try {
			await (await store())?.put(imageKey(channel, id), new Response(blob, { headers: { 'Content-Type': blob.type } }));
		} catch {}
	},
	/** Pictures that are deleted on the server do not stay here either. */
	async dropImages(channel: string, ids: readonly string[]): Promise<void> {
		try {
			const cache = await store();
			for (const id of ids) await cache?.delete(imageKey(channel, id));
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
