import { loadAttachment } from './attachments';
import { deviceCache } from './deviceCache';
import type { CrewFile } from './types';

/** Voice messages on this device: loaded once, then they play again without a connection. */

/** The ones used last, at the end. The next one is loaded while the one before still plays. */
const near = new Map<string, Promise<Blob>>();
const MAX_NEAR = 6;

export function recordingBlob(channel: string, file: CrewFile): Promise<Blob> {
	const name = `${channel}:${file.id}:${file.key ?? ''}`;
	const known = near.get(name);
	near.delete(name);
	const blob = known ?? load(channel, file);
	near.set(name, blob);
	if (!known) blob.catch(() => near.delete(name));
	for (const old of near.keys()) {
		if (near.size <= MAX_NEAR) break;
		near.delete(old);
	}
	return blob;
}

async function load(channel: string, file: CrewFile): Promise<Blob> {
	const kept = await deviceCache.image(channel, file);
	if (kept) return kept;
	const blob = await loadAttachment(file);
	void deviceCache.saveImage(channel, file, blob);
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
