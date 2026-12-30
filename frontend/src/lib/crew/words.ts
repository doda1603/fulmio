import { crewApi } from './api';
import { deviceCache } from './deviceCache';
import { createFilter, type WordList } from './offence';

let loaded: Promise<(text: string) => string> | null = null;

/** The filter for encrypted texts. Its words are asked for once, and kept for a time without a connection. */
export function loadFilter(): Promise<(text: string) => string> {
	loaded ??= (async () => {
		const fresh = await crewApi.words().catch(() => null);
		if (fresh) void deviceCache.saveWords(fresh);
		// Without an answer the next text asks again
		else loaded = null;
		const words: WordList = fresh ?? (await deviceCache.words()) ?? { list: [], add: [], allow: [] };
		return createFilter(words);
	})();
	return loaded;
}
