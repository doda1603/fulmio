/**
 * The app for Android from our own page updates itself, no store does it for us. Most people should not notice: once
 * they have allowed Fulmio to install, the new version is loaded in the background and put in place as soon as nobody
 * uses the app. Only the permission has to be explained once, and before Android 12 each update is confirmed.
 *
 * A version that Google has never seen is different: Play Protect then asks whether it may have a look at it, in front of
 * whatever is on screen (tried out in January 2027, Android 17). That must not happen out of nowhere, so until it is
 * marked as scanned it is only offered.
 *
 * No user interface here, that is components/SelfUpdate.tsx. In Java: src/direct/java/app/fulmio/Updater.java.
 */
import { writable, type Readable } from '../store';
import type { AppUpdate } from './appVersion';
import type { FulmioPlugin } from './bridge';

export type SelfUpdateStep =
	/** Nobody has allowed it yet, or Android wants to ask each time: somebody has to tap */
	| 'offer'
	/** Explains the one switch in the settings */
	| 'permission'
	| 'loading'
	/** Google is going to ask as well. Its window covers ours, so this has to be said before. */
	| 'ready'
	/** Android takes over, the app is about to end */
	| 'installing'
	| 'failed';

export interface SelfUpdate {
	update: AppUpdate;
	step: SelfUpdateStep;
	percent: number;
	/** What is written there depends on it: afterwards Fulmio does it alone */
	quiet: boolean;
	/** Somebody has opened it, otherwise there is only the bar */
	open: boolean;
}

type Native = Pick<FulmioPlugin, 'updateState' | 'allowUpdates' | 'loadUpdate' | 'installUpdate' | 'putOffUpdate'>;

export interface SelfUpdateDeps {
	native: Native;
	/** Where the file lies */
	address: (version: string) => string;
	/** Somebody is in a call, or something is open that is not saved yet */
	busy: () => boolean;
	visible: () => boolean;
}

export function createSelfUpdate({ native, address, busy, visible }: SelfUpdateDeps) {
	const view = writable<SelfUpdate | null>(null);
	let now: SelfUpdate | null = null;
	/** The version that lies on the phone, ready to be put in place */
	let ready: string | null = null;
	let loading: { version: string; done: Promise<void> } | null = null;
	/** That one may go in without anybody watching */
	let alone: string | null = null;
	/** Putting it in place without being asked did not work: from then on somebody is asked */
	let quietFailed = false;

	function show(change: Partial<SelfUpdate>): void {
		if (now) view.set((now = { ...now, ...change }));
	}

	function load({ newest, file }: AppUpdate): Promise<void> {
		if (ready === newest) return Promise.resolve();
		if (loading?.version !== newest) {
			const done = native.loadUpdate({ url: address(newest), ...file! }).then(
				() => void (ready = newest),
				(error: unknown) => {
					loading = null;
					throw error;
				}
			);
			loading = { version: newest, done };
		}
		return loading.done;
	}

	/** Loads it and puts it in place right away, somebody is watching */
	async function go(): Promise<void> {
		if (!now) return;
		const { update } = now;
		show({ step: 'loading', percent: ready === update.newest ? 100 : 0 });
		try {
			await load(update);
		} catch {
			show({ step: 'failed' });
			return;
		}
		if (update.scanned) await install();
		else show({ step: 'ready' });
	}

	async function install(): Promise<void> {
		show({ step: 'installing' });
		await native.installUpdate({ later: false }).catch(() => show({ step: 'failed' }));
	}

	return {
		view: view as Readable<SelfUpdate | null>,

		/** The server has a newer version, or null again. Called once an hour. */
		async offer(update: AppUpdate | null): Promise<void> {
			if (!update?.file) {
				view.set((now = alone = null));
				return;
			}
			// Somebody is in the middle of it
			if (now?.open) return;
			const { allowed = false, quiet = false } = await native.updateState();
			alone = allowed && quiet && update.scanned && !quietFailed ? update.newest : null;
			if (alone !== null && !update.must) {
				view.set((now = null));
				// Without a connection it is tried again in an hour
				await load(update).catch(() => {});
				if (!visible()) await this.left();
				return;
			}
			view.set((now = { update, quiet, step: 'offer', percent: 0, open: update.must }));
		},

		/** Somebody has tapped on "Aktualisieren" */
		async start(): Promise<void> {
			if (!now) return;
			show({ open: true });
			const { allowed } = await native.updateState();
			if (allowed) await go();
			else show({ step: 'permission' });
		},

		async allow(): Promise<void> {
			const { allowed } = await native.allowUpdates();
			if (allowed) await go();
		},

		install,

		close(): void {
			if (now && !now.update.must) show({ open: false, step: 'offer' });
		},

		progress(percent: number): void {
			if (now?.step === 'loading') show({ percent });
		},

		/** Android did not put it in place. `cancelled`: somebody has said no. */
		failed({ cancelled, later }: { cancelled: boolean; later: boolean }): void {
			if (later) quietFailed = true;
			else if (now) show({ step: cancelled ? 'offer' : 'failed', open: !cancelled || now.update.must });
		},

		/** The app is no longer on screen */
		async left(): Promise<void> {
			if (ready === null || ready !== alone || now?.open || quietFailed || busy()) return;
			const { allowed, quiet } = await native.updateState();
			// Before Android 12 a question would appear out of nowhere
			if (!allowed || !quiet || visible() || busy()) return;
			await native.installUpdate({ later: true }).catch(() => void (quietFailed = true));
		},

		/** Somebody is back before it happened. Whether they have something open then is only known when they leave again. */
		async returned(): Promise<void> {
			if (ready !== null && !now?.open) await native.putOffUpdate().catch(() => {});
		}
	};
}

export type SelfUpdater = ReturnType<typeof createSelfUpdate>;

const current = /* @__PURE__ */ writable<SelfUpdater | null>(null);
/** Null in the version from the store, and on iOS */
export const selfUpdater: Readable<SelfUpdater | null> = current;

/** Takes over from the store, if this app is the one from our own page. */
export async function startSelfUpdate(address: SelfUpdateDeps['address'], busy: () => boolean): Promise<SelfUpdater | null> {
	const { fulmio } = await import('./bridge');
	// An app from before there was such a thing does not know the question
	const { possible } = await fulmio.updateState().catch(() => ({ possible: false }));
	if (!possible) return null;
	const visible = () => document.visibilityState === 'visible';
	const own = createSelfUpdate({ native: fulmio, address, busy, visible });
	await Promise.all([fulmio.addListener('updateLoading', ({ percent }) => own.progress(percent)), fulmio.addListener('updateFailed', (why) => own.failed(why))]);
	document.addEventListener('visibilitychange', () => void (visible() ? own.returned() : own.left()));
	current.set(own);
	return own;
}
