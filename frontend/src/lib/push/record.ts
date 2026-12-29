// What this device remembers about push. A subscription can get lost without anybody noticing: the
// browser drops it, the push service forgets it, a new password ends it. By this record the app
// knows that it belongs here and gets it back.

const DEVICE_KEY = 'push_device';
const OFFER_KEY = 'push_offer';
const DAY = 24 * 60 * 60 * 1000;
/** After the first and the second "not now". After the third nobody asks again. */
const PAUSES = [14 * DAY, 90 * DAY];

export interface PushRecord {
	/** Account that wants its messages here. Not deleted when signing out: signing in again is enough. */
	owner: string;
	on: boolean;
	/** It has worked here before. If it is off then, something went wrong. */
	had?: boolean;
}

function read<T>(key: string, storage: Storage): T | null {
	try {
		const value: unknown = JSON.parse(storage.getItem(key) ?? 'null');
		return value && typeof value === 'object' ? (value as T) : null;
	} catch {
		return null;
	}
}

function write(key: string, value: object, storage: Storage) {
	try {
		storage.setItem(key, JSON.stringify(value));
	} catch {
		// Without storage it has to be switched on again when it gets lost, no more
	}
}

export const readRecord = (user: string, storage: Storage = localStorage): PushRecord | null => {
	const record = read<PushRecord>(DEVICE_KEY, storage);
	return record?.owner === user ? record : null;
};

export const writeRecord = (record: PushRecord, storage: Storage = localStorage) => write(DEVICE_KEY, record, storage);

interface Offer {
	user: string;
	refused: number;
	at: number;
}

/** Whether somebody may be asked: not again right after "not now", and at some point not at all. */
export function mayOffer(user: string, now: number, storage: Storage = localStorage): boolean {
	const offer = read<Offer>(OFFER_KEY, storage);
	if (offer?.user !== user) return true;
	const pause = PAUSES[offer.refused - 1];
	return pause !== undefined && now - offer.at >= pause;
}

export function refuseOffer(user: string, now: number, storage: Storage = localStorage) {
	const offer = read<Offer>(OFFER_KEY, storage);
	write(OFFER_KEY, { user, refused: (offer?.user === user ? offer.refused : 0) + 1, at: now }, storage);
}
