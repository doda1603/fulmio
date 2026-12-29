/**
 * Push on this very device, connected to the browser and the server. One for all modules: a
 * subscription belongs to the browser, not to a module. The logic is in device.ts.
 */
import { t } from '@lingui/core/macro';
import { authService, authToken, currentUser } from '$lib/authService';
import { config } from '$lib/config';
import { serverText, type Refusal } from '$lib/i18n/serverText';
import { afterBackendWake } from '$lib/net/backendWake';
import type { ArrivedMessage, WorkerMessage } from '$lib/pwa/pushWorker';
import { pushService } from '$lib/pushService';
import { get } from '$lib/store';
import { createPushDevice, type StoredDevice, type TestAnswer } from './device';
import { readEnvironment } from './way';

const ARRIVAL_MS = 12_000;
const WORKER_MS = 10_000;
/** So often at most, unless something points to a change */
const SYNC_EVERY = 60 * 60 * 1000;

async function api(method: 'GET' | 'POST' | 'DELETE' | 'PUT', path: string, body?: object): Promise<Response> {
	const response = await fetch(`${config.apiBaseUrl}/push/${path}`, {
		method,
		headers: { ...authService.getAuthHeaders(), 'Content-Type': 'application/json' },
		body: body && JSON.stringify(body)
	}).catch(() => {
		throw new Error(t`Keine Verbindung zum Server. Bitte gleich noch einmal versuchen.`);
	});
	if (response.ok) return response;
	const refusal = (await response.json().catch(() => ({}))) as Refusal;
	throw new Error(serverText(response.status < 500 ? refusal : null, t`Der Server antwortet gerade nicht. Bitte gleich noch einmal versuchen.`));
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
	const raw = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
	return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

const worker = () => ('serviceWorker' in navigator ? navigator.serviceWorker : null);

export const pushHere = createPushDevice({
	user: () => (authService.getToken() ? (get(currentUser)?.id ?? null) : null),
	environment: readEnvironment,
	ask: () => Notification.requestPermission(),
	async registration(wait) {
		const container = worker();
		if (!container || !('PushManager' in window)) return null;
		if (!wait) return (await container.getRegistration()) ?? null;
		// `ready` never comes without a worker, in development for example
		return Promise.race([container.ready, new Promise<null>((resolve) => setTimeout(() => resolve(null), WORKER_MS))]);
	},
	async devices() {
		try {
			const { subscriptions } = (await (await api('GET', 'status')).json()) as { subscriptions?: StoredDevice[] | null };
			return subscriptions ?? [];
		} catch {
			return null;
		}
	},
	async publicKey() {
		return keyBytes(((await (await api('GET', 'public-key')).json()) as { publicKey: string }).publicKey);
	},
	async signUp({ endpoint, keys }) {
		await api('POST', 'subscribe', {
			endpoint,
			p256dh: keys?.p256dh,
			auth: keys?.auth,
			expiration: null,
			timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			userAgent: navigator.userAgent,
			enabled: true
		});
	},
	async signOff(endpoint) {
		await api('DELETE', 'subscribe', { endpoint });
	},
	async test(endpoint, mark) {
		return (await (await api('POST', 'test', { endpoint, mark })).json()) as TestAnswer;
	},
	arrival: (mark) =>
		new Promise((resolve) => {
			const done = (arrived: boolean) => {
				worker()?.removeEventListener('message', hear);
				clearTimeout(timer);
				resolve(arrived);
			};
			const hear = ({ data }: MessageEvent<WorkerMessage>) => {
				if (data.type === 'PUSH_TEST' && (data as ArrivedMessage).mark === mark) done(true);
			};
			const timer = setTimeout(done, ARRIVAL_MS, false);
			worker()?.addEventListener('message', hear);
		})
});

/** Silences another device of the account. It keeps quiet until somebody switches it on there again. */
export async function silenceDevice(id: string): Promise<void> {
	await api('PUT', `devices/${id}/off`);
	await pushHere.sync();
}

const NO_WEATHER = { report_enabled: false, rain_enabled: false, storm_enabled: false, warnings_enabled: false };

/**
 * Switches push on here, straight from the click (see `enable`). `weather`: whether that includes
 * messages about the weather. The server sends them unless told otherwise, so for an account that
 * has never had any before they start switched off if somebody only asked for those of a module.
 */
export async function enablePush(weather: boolean): Promise<void> {
	const { lost } = pushHere.getView();
	await pushHere.enable();
	if (weather || lost || pushHere.getView().others.length > 0) return;
	const prefs = await pushService.getPreferences();
	if (prefs?.stored === false) await pushService.savePreferences({ ...prefs, ...NO_WEATHER });
}

/** Keeps the subscription alive for as long as the app is open. Called once from start.ts. */
export function watchPush(): void {
	let last = 0;
	let permission: NotificationPermission | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function check(now: boolean) {
		const current = readEnvironment().permission;
		if (!now && current === permission && Date.now() - last < SYNC_EVERY) return;
		permission = current;
		last = Date.now();
		clearTimeout(timer);
		// Not in the way of what the page loads for itself
		timer = setTimeout(() => void afterBackendWake(() => pushHere.sync()), 1500);
	}

	// Signing in, a new password: both come with a new token
	let token: string | null = null;
	authToken.subscribe((next) => {
		if (next === token) return;
		token = next;
		check(true);
	});
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') check(false);
	});
	worker()?.addEventListener('message', ({ data }: MessageEvent<WorkerMessage>) => {
		if (data.type === 'PUSH_CHANGED') check(true);
	});
	// Not everywhere, Safari does not know this name in all versions
	void navigator.permissions
		?.query({ name: 'notifications' })
		.then((status) => status.addEventListener('change', () => check(true)))
		.catch(() => {});
}
