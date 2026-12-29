import type { FulmioPlugin } from './bridge';

/** Bytes in one piece on their way to the system. Divisible by three, so the Base64 of the pieces fits together. */
export const PIECE = 3 * 512 * 1024;

type Sharer = Pick<FulmioPlugin, 'openFile' | 'addToFile' | 'share'>;

function base64(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(new Blob([bytes]));
	});
}

async function hand(system: Sharer, file: File): Promise<string> {
	const { id } = await system.openFile({ name: file.name });
	for (let at = 0; at < file.size; at += PIECE) {
		const piece = new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer());
		await system.addToFile({ id, data: await base64(piece) });
	}
	return id;
}

/**
 * `navigator.share` with the menu of the system. The web view on Android has none, and the one on iOS
 * refuses as soon as a tap lies too far back, for example because a file was loaded first.
 */
export function createShare(system: Sharer): (data?: ShareData) => Promise<void> {
	return async ({ title, text, url, files = [] } = {}) => {
		const ids: string[] = [];
		for (const file of files) ids.push(await hand(system, file));
		const { shared } = await system.share({ title, text, url, ...(ids.length > 0 ? { files: ids } : {}) });
		if (!shared) throw new DOMException('Share canceled', 'AbortError');
	};
}
