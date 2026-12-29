import { t } from '@lingui/core/macro';
import { serverText, type Refusal } from '../i18n/serverText';

export class ApiFehler extends Error {
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
	}
}

export interface AnfrageDeps {
	apiBaseUrl: string;
	getToken(): string | null;
	/** Checks the session; if it has expired, Fulmio shows the sign-in */
	onSessionExpired(): void;
}

export type Anfrage = <T>(path: string, opts?: { method?: string; body?: string }) => Promise<{ status: number; body: T }>;

/**
 * Queries the Fulmio API. Without a network it fails with a `TypeError` like `fetch` itself, otherwise with the
 * server's sentence. 409 is returned, the storage layer evaluates it.
 */
export function createAnfrage(deps: AnfrageDeps): Anfrage {
	return async <T>(path: string, opts: { method?: string; body?: string } = {}) => {
		const r = await fetch(deps.apiBaseUrl + path, {
			...opts,
			cache: 'no-store',
			headers: { Authorization: 'Bearer ' + (deps.getToken() || ''), ...(opts.body && { 'Content-Type': 'application/json' }) },
		});
		const body = ((await r.json().catch(() => null)) ?? {}) as T & Refusal & { offline?: boolean };
		// Without a network, Fulmio's service worker responds with 503 and {offline: true}
		if (r.status === 503 && body.offline) throw new TypeError('offline');
		if (r.status === 401) {
			// Fulmio checks the session and shows the sign-in. Unsaved changes stay on the device
			deps.onSessionExpired();
			throw new ApiFehler(t`Deine Anmeldung ist abgelaufen. Melde dich in Fulmio neu an.`, 401);
		}
		if (!r.ok && r.status !== 409) throw new ApiFehler(serverText(body, t`Fehler ${r.status}`), r.status);
		return { status: r.status, body };
	};
}
