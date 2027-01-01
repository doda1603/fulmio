/**
 * Old versions of the apps. The page on the web always comes fresh from the server, an app stays as it was
 * installed until somebody updates it. The server names two versions per store (backend: app_versions.go): the
 * newest one, which is offered, and the oldest one that still works with it. Below that only the update is left.
 *
 * Whatever goes wrong here, the app goes on as if there were nothing new.
 */
import { config } from '../config';
import { held } from '../pwa/appUpdate';
import { get, writable, type Readable } from '../store';
import { startSelfUpdate } from './selfUpdate';

/** Where the app comes from. `direct` is the one for Android from our own page, it updates itself. */
export type Platform = 'ios' | 'android' | 'direct';

export interface AppUpdate {
	/** This version no longer works with the server */
	must: boolean;
	installed: string;
	newest: string;
	platform: Platform;
	/** Page of the app in the store, null if the server names none */
	store: string | null;
	/** What the file has to look like, only without a store */
	file?: { size: number; sha256: string };
	/** Google knows this file already. Otherwise Play Protect asks, and somebody has to be there for that. */
	scanned?: boolean;
}

/** An update may come from nowhere else, even if somebody has taken over the server. */
const STORES: Record<Platform, string | null> = { ios: 'https://apps.apple.com/', android: 'https://play.google.com/store/apps/', direct: null };

/** How long an answer counts, and the pause after a failed one or while the app is locked */
export const ASK_EVERY_MS = 60 * 60_000;
export const ASK_AGAIN_MS = 60_000;
const LATER_KEY = 'app_update_later';
/** Without a store nobody else reminds people, so "Später" does not last until the next version */
export const REMIND_MS = 3 * 24 * 60 * 60_000;

function numbersOf(version: unknown): number[] | null {
	return typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version.split('.').map(Number) : null;
}

/** Negative if `a` is older than `b` */
function compare(a: number[], b: number[]): number {
	return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** What the answer of the server means for the installed version, null if there is nothing to do. */
export function updateFor(installed: string, answer: unknown, platform: Platform): AppUpdate | null {
	const { oldest, newest, store, size, sha256, quiet } = (answer as Partial<Record<Platform, Record<string, unknown>>> | null)?.[platform] ?? {};
	const [here, there, needed] = [installed, newest, oldest].map(numbersOf);
	if (!here || !there || compare(here, there) >= 0) return null;
	const file = typeof size === 'number' && typeof sha256 === 'string' ? { size, sha256 } : null;
	if (platform === 'direct' && !file) return null;
	const ours = STORES[platform];
	return {
		// Never ask for a version the store does not have
		must: needed !== null && compare(here, needed) < 0 && compare(needed, there) <= 0,
		installed,
		newest: newest as string,
		platform,
		store: ours !== null && typeof store === 'string' && store.startsWith(ours) ? store : null,
		...(platform === 'direct' && { file: file!, scanned: quiet === true })
	};
}

export interface VersionDeps {
	platform: Platform;
	installed: () => Promise<string>;
	ask: () => Promise<unknown>;
	storage: Pick<Storage, 'getItem' | 'setItem'>;
	show: (update: AppUpdate | null) => void;
	now?: () => number;
}

export function createVersionCheck({ platform, installed, ask, storage, show, now = Date.now }: VersionDeps) {
	let next = 0;
	let asking = false;
	function putOff({ newest }: AppUpdate): boolean {
		const [version, since] = storage.getItem(LATER_KEY)?.split('@') ?? [];
		return version === newest && (platform !== 'direct' || now() - Number(since) < REMIND_MS);
	}
	return async function check(): Promise<void> {
		if (asking || now() < next) return;
		asking = true;
		let pause = ASK_AGAIN_MS;
		try {
			const update = updateFor(await installed(), await ask(), platform);
			if (!update?.must) pause = ASK_EVERY_MS;
			show(update && !update.must && putOff(update) ? null : update);
		} catch {
			// No connection, or a server that does not know the question
		}
		next = now() + pause;
		asking = false;
	};
}

const current = /* @__PURE__ */ writable<AppUpdate | null>(null);
export const appUpdate: Readable<AppUpdate | null> = current;

/** Not now. The version after this one is offered again, without a store this one too after some days. */
export function updateLater({ newest }: AppUpdate): void {
	localStorage.setItem(LATER_KEY, `${newest}@${Date.now()}`);
	current.set(null);
}

/** Puts the app away, as going back does at the start of every app on Android. */
export async function leaveApp(): Promise<void> {
	const { App } = await import('@capacitor/app');
	await App.minimizeApp();
}

export async function watchAppVersion(): Promise<void> {
	const [{ App }, { Capacitor }] = await Promise.all([import('@capacitor/app'), import('@capacitor/core')]);
	const ios = Capacitor.getPlatform() === 'ios';
	// The version is part of the address, so that nothing on the way hands out an old file
	const own = ios ? null : await startSelfUpdate((version) => `${config.apiBaseUrl}/app/android/fulmio.apk?v=${version}`, () => get(held));
	const check = createVersionCheck({
		platform: ios ? 'ios' : own ? 'direct' : 'android',
		installed: async () => (await App.getInfo()).version,
		async ask() {
			const response = await fetch(`${config.apiBaseUrl}/app/versions`);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			return response.json();
		},
		storage: localStorage,
		show: own ? (update) => void own.offer(update) : current.set
	});
	void check();
	document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void check());
	window.addEventListener('online', () => void check());
}
