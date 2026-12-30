import { crewApi } from './api';
import { deviceCache } from './deviceCache';
import type { CrewFile } from './types';

/** Voice messages on this device: loaded once, then they play again without a connection. */

/** The ones used last, at the end. The next one is loaded while the one before still plays. */
const near = new Map<string, Promise<Blob>>();
const MAX_NEAR = 6;

export function recordingBlob(channel: string, file: CrewFile): Promise<Blob> {
	const known = near.get(file.id);
	near.delete(file.id);
	const blob = known ?? load(channel, file);
	near.set(file.id, blob);
	if (!known) blob.catch(() => near.delete(file.id));
	for (const old of near.keys()) {
		if (near.size <= MAX_NEAR) break;
		near.delete(old);
	}
	return blob;
}

async function load(channel: string, file: CrewFile): Promise<Blob> {
	const kept = await deviceCache.image(channel, file.id);
	if (kept) return kept;
	const blob = await crewApi.file(file, false, () => {}, new AbortController().signal);
	void deviceCache.saveImage(channel, file.id, blob);
	return blob;
}

export const forgetRecordings = () => near.clear();

const RATE = 'crew_rate';

/** How fast this device plays them */
export const storedRate = {
	read(): number {
		try {
			return Number(localStorage.getItem(RATE)) || 1;
		} catch {
			return 1;
		}
	},
	write(rate: number) {
		try {
			localStorage.setItem(RATE, String(rate));
		} catch {}
	}
};
