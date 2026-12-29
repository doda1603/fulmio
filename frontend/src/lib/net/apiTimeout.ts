/**
 * Every request to the own API ends after a while, also where a service does not
 * set a timeout itself (most of them). Without it a connection that silently died
 * (mobile network, a sleeping backend that never comes back) left the page
 * waiting forever: AuthGuard on "App wird geladen…", the Finanzplan on "speichert".
 *
 * A request that runs out rejects like a lost connection (TypeError "Failed to
 * fetch …"), so the existing offline handling takes over: authService keeps the
 * stored user, the shopping list shows its copy, the Finanzplan saves later.
 */

/** Long enough for Render to wake the backend (about a minute). */
export const API_TIMEOUT_MS = 90_000;
/** Photo uploads over a mobile network, and deleting an account with everything it has written. */
export const API_SLOW_TIMEOUT_MS = 180_000;
/** Attachments of Crew, up to 25 MB over a mobile network. */
export const API_FILE_TIMEOUT_MS = 300_000;

/** Timeout for a request to url, or null when it is not one of ours. */
export function apiTimeoutMs(url: string, apiBase: string): number | null {
	if (!apiBase || !url.startsWith(apiBase)) return null;
	const rest = url.slice(apiBase.length);
	if (rest !== '' && !rest.startsWith('/') && !rest.startsWith('?')) return null; // /api-other
	const path = rest.split(/[?#]/)[0];
	if (/^\/crew\/(admin\/)?files\//.test(path)) return API_FILE_TIMEOUT_MS;
	if (path.endsWith('/photos/upload') || path === '/auth/delete-account') return API_SLOW_TIMEOUT_MS;
	return API_TIMEOUT_MS;
}

function absolute(url: string): string {
	try {
		return new URL(url, globalThis.location?.href).href;
	} catch {
		return url;
	}
}

function requestUrl(input: RequestInfo | URL): string {
	if (typeof input === 'string') return input;
	if (input instanceof URL) return input.href;
	return input.url;
}

type AbortSignalStatics = typeof AbortSignal & {
	timeout?: (ms: number) => AbortSignal;
	any?: (signals: AbortSignal[]) => AbortSignal;
};

let installed = false;

/** Wraps window.fetch once. apiBase is config.apiBaseUrl, absolute or relative. */
export function installApiTimeout(apiBase: string): void {
	if (installed || typeof globalThis.fetch !== 'function') return;
	const statics = AbortSignal as AbortSignalStatics;
	if (typeof statics.timeout !== 'function') return; // very old browsers keep the old behaviour
	installed = true;

	const base = absolute(apiBase).replace(/\/$/, '');
	const original = globalThis.fetch.bind(globalThis);

	globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const ms = apiTimeoutMs(absolute(requestUrl(input)), base);
		if (ms === null) return original(input, init);

		const own = init?.signal ?? (input instanceof Request ? input.signal : undefined);
		const timeout = statics.timeout!(ms);
		let signal: AbortSignal = timeout;
		if (own) {
			// The caller's own cancel keeps working; without AbortSignal.any it stays as it was.
			if (typeof statics.any !== 'function') return original(input, init);
			signal = statics.any([own, timeout]);
		}
		try {
			return await original(input, { ...init, signal });
		} catch (error) {
			if (timeout.aborted && !own?.aborted) {
				throw new TypeError(`Failed to fetch: keine Antwort nach ${Math.round(ms / 1000)} s`);
			}
			throw error;
		}
	};
}
