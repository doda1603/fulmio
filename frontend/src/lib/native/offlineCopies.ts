import { ACCOUNT_CACHES } from '../pwa/accountData';
import { neverCached } from '../pwa/apiRoutes';

/** After this long the copy is shown instead, the answer still renews it */
export const PATIENCE_MS = 5_000;
/** How old a copy may be while the server is only slow, and how old without any connection */
export const SLOW_MAX_AGE_MS = 60 * 60_000;
export const OFFLINE_MAX_AGE_MS = 24 * 60 * 60_000;
const MAX_COPIES = 100;
const STAMP = 'x-copied-at';

type Fetch = typeof globalThis.fetch;

export interface CopyStore {
	match(url: string): Promise<Response | undefined>;
	put(url: string, response: Response): Promise<void>;
	keys(): Promise<readonly { url: string }[]>;
	delete(url: string): Promise<boolean>;
}

/** Cleared when somebody signs out, like everything in ACCOUNT_CACHES. */
const deviceStore = (): Promise<CopyStore> => caches.open(ACCOUNT_CACHES.prodApi);

/**
 * In the browser the service worker answers from its copies when there is no connection. The apps have
 * none, so `fetch` itself does it there, with the same rule for what is never kept.
 */
export function withOfflineCopies(original: Fetch, apiBase: string, open: () => Promise<CopyStore> = deviceStore, now: () => number = Date.now): Fetch {
	const base = apiBase.replace(/\/$/, '');

	async function copyOf(url: string, maxAge: number): Promise<Response | null> {
		try {
			const copy = await (await open()).match(url);
			return copy && now() - Number(copy.headers.get(STAMP)) <= maxAge ? copy : null;
		} catch {
			return null;
		}
	}

	async function keep(url: string, response: Response): Promise<void> {
		try {
			const headers = new Headers(response.headers);
			headers.set(STAMP, String(now()));
			const store = await open();
			await store.put(url, new Response(await response.arrayBuffer(), { status: response.status, headers }));
			const keys = await store.keys();
			for (const { url: old } of keys.slice(0, Math.max(0, keys.length - MAX_COPIES))) await store.delete(old);
		} catch {
			// A full device only means that there is nothing to show without a connection
		}
	}

	return async (input, init) => {
		const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
		if (method.toUpperCase() !== 'GET' || !url.startsWith(`${base}/`) || neverCached(new URL(url).pathname)) return original(input, init);

		const answer = original(input, init).then((response) => {
			if (response.ok) void keep(url, response.clone());
			return response;
		});
		let timer: ReturnType<typeof setTimeout> | undefined;
		const slow = new Promise<null>((resolve) => (timer = setTimeout(resolve, PATIENCE_MS, null)));
		try {
			const first = await Promise.race([answer, slow]);
			if (first) return first;
			const copy = await copyOf(url, SLOW_MAX_AGE_MS);
			if (!copy) return await answer;
			answer.catch(() => {});
			return copy;
		} catch (error) {
			if (init?.signal?.aborted) throw error;
			const copy = await copyOf(url, OFFLINE_MAX_AGE_MS);
			if (copy) return copy;
			throw error;
		} finally {
			clearTimeout(timer);
		}
	};
}
