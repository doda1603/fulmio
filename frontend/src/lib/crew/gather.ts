import type { StoredFile, StoredFiles } from './types';

/** Fewer than this look like the end of the list */
const ENOUGH = 20;

/**
 * Loads the next part of a list of attachments. Encrypted ones the server hands out whatever they
 * are, only this device can tell: `wanted` picks from them, so it goes on until there is something
 * to show. `next` is where the server has to go on, that counts all of them.
 */
export async function gather<T extends StoredFiles>(
	fetch: (skip: number) => Promise<T>,
	open: (file: StoredFile) => Promise<StoredFile>,
	wanted: (file: StoredFile) => boolean,
	skip: number
): Promise<T & { next: number }> {
	const files: StoredFile[] = [];
	let next = skip;
	let page: T;
	do {
		page = await fetch(next);
		next += page.files.length;
		files.push(...(await Promise.all(page.files.map(open))).filter(wanted));
	} while (page.more && page.files.length > 0 && files.length < ENOUGH);
	return { ...page, files, next };
}
