/**
 * Push on the device in hand, for all modules: what it takes, switching it on and off, and getting
 * a lost subscription back. No surface, the components read `getView` (usePushDevice.ts).
 */
import { t } from '@lingui/core/macro';
import { readRecord, writeRecord } from './record';
import { hurdleOf, wayFor, type PushEnvironment, type PushWay } from './way';

export interface OtherDevice {
	id: string;
	user_agent?: string | null;
	updated_at?: string;
}

export interface StoredDevice extends OtherDevice {
	endpoint: string;
	/** Off: silenced from another device */
	enabled?: boolean;
}

export interface PushDeviceView {
	/** Null until it is known */
	way: PushWay | null;
	/** It has worked here before and is off now */
	lost: boolean;
	/** Other devices of the account that get messages */
	others: readonly OtherDevice[];
}

export interface TestAnswer {
	configured: boolean;
	accepted: boolean;
	gone: boolean;
}

/** `arrived`: this browser has got it. `sent`: on its way, but nothing came back in time. */
export type TestResult = 'arrived' | 'sent' | 'failed' | 'unconfigured';

/** The part of ServiceWorkerRegistration this takes */
export interface PushRegistration {
	pushManager: Pick<PushManager, 'getSubscription' | 'subscribe'>;
}

export interface PushDeviceDeps {
	user: () => string | null;
	environment: () => PushEnvironment;
	/** The worker, `wait` until it is there. Null without one. */
	registration: (wait: boolean) => Promise<PushRegistration | null>;
	/** The question of the browser */
	ask: () => Promise<NotificationPermission>;
	/** Null without an answer of the server */
	devices: () => Promise<StoredDevice[] | null>;
	publicKey: () => Promise<Uint8Array<ArrayBuffer>>;
	signUp: (subscription: PushSubscriptionJSON) => Promise<void>;
	signOff: (endpoint: string) => Promise<void>;
	test: (endpoint: string, mark: string) => Promise<TestAnswer>;
	/** Resolves with true once the message with this mark has arrived in the browser, with false after a while */
	arrival: (mark: string) => Promise<boolean>;
	storage?: Storage;
}

const sameKey = (stored: ArrayBuffer | null | undefined, key: Uint8Array) => {
	// Some browsers do not tell it, then it has to be believed
	if (!stored) return true;
	const bytes = new Uint8Array(stored);
	return bytes.length === key.length && bytes.every((byte, i) => byte === key[i]);
};

/** The browser leaves these questions unanswered if its push service is not there. */
const ASK_MS = 5000;
/** A browser that has never had push first signs up there itself, measured up to 27 seconds in a new Chrome */
const SUBSCRIBE_MS = 60_000;

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout>;
	const limit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(t`Der Push-Dienst dieses Geräts antwortet nicht. Die App schließen, wieder öffnen und noch einmal versuchen.`)), ms);
	});
	return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export function createPushDevice(deps: PushDeviceDeps) {
	const { storage = localStorage } = deps;
	let view: PushDeviceView = { way: null, lost: false, others: [] };
	const listeners = new Set<() => void>();
	/** One after the other: two at once would sign up twice */
	let last: Promise<unknown> = Promise.resolve();
	/** A comparison that has not begun yet, everybody who asks meanwhile shares it */
	let next: Promise<void> | null = null;

	function inTurn<T>(action: () => Promise<T>): Promise<T> {
		const mine = last.then(action, action);
		last = mine.catch(() => {});
		return mine;
	}

	/** `known`: false if the browser did not say whether there is a subscription */
	function show(subscribed: boolean, others: readonly OtherDevice[] = view.others, known = true) {
		const user = deps.user();
		const way = user ? wayFor(deps.environment(), subscribed) : null;
		const record = user ? readRecord(user, storage) : null;
		view = { way, others, lost: known && !!record?.on && !!record.had && way !== 'on' && way !== null };
		for (const listener of listeners) listener();
	}

	const current = () => within((async () => (await (await deps.registration(false))?.pushManager.getSubscription()) ?? null)(), ASK_MS);

	/** A subscription that fits the key of the server, and signed up there. */
	async function subscribe(user: string): Promise<PushSubscription> {
		const registration = await deps.registration(true);
		if (!registration) throw new Error(t`Die App ist noch nicht ganz geladen. Bitte die Seite neu laden und es noch einmal versuchen.`);
		const key = await deps.publicKey();
		let subscription = await current();
		// The server has got another key: messages to this one do not get through any more
		if (subscription && !sameKey(subscription.options?.applicationServerKey, key)) {
			await subscription.unsubscribe().catch(() => {});
			subscription = null;
		}
		try {
			subscription ??= await within(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), SUBSCRIBE_MS);
		} catch {
			const { app, platform } = deps.environment();
			if (app && platform === 'ios') throw new Error(t`Der Push-Dienst von Apple antwortet nicht. Er braucht eine Verbindung. Versuch es gleich noch einmal.`);
			if (app) throw new Error(t`Der Push-Dienst von Google antwortet nicht. Er braucht eine Verbindung und die Google-Play-Dienste auf diesem Handy.`);
			throw new Error(t`Der Push-Dienst des Browsers antwortet nicht. In Brave muss er in den Einstellungen unter „Datenschutz“ eingeschaltet sein, sonst hilft es später.`);
		}
		await deps.signUp(subscription.toJSON());
		writeRecord({ owner: user, on: true, had: true }, storage);
		return subscription;
	}

	const othersOf = (devices: readonly StoredDevice[], endpoint: string | undefined) => devices.filter((d) => d.enabled !== false && d.endpoint !== endpoint);

	/**
	 * Compares browser, server and record, and repairs what does not fit: after signing in, at every
	 * start, and when the permission changes. Never asks for permission.
	 */
	async function sync(): Promise<void> {
		const user = deps.user();
		if (!user) return show(false, []);
		const [subscription, devices] = await Promise.all([current().catch(() => undefined), deps.devices()]);
		if (subscription === undefined) return show(false, devices ?? [], false);
		// Without the server nothing can be compared, what the browser says has to do
		if (!devices) return show(!!subscription && !!readRecord(user, storage)?.on);
		const mine = devices.find((d) => d.endpoint === subscription?.endpoint);
		const others = othersOf(devices, subscription?.endpoint);
		const record = readRecord(user, storage);

		if (mine?.enabled === false) {
			// Silenced from another device, that counts here too
			writeRecord({ owner: user, on: false }, storage);
			await subscription!.unsubscribe().catch(() => {});
			await deps.signOff(mine.endpoint).catch(() => {});
			return show(false, others);
		}
		if (mine) {
			if (!record?.on || !record.had) writeRecord({ owner: user, on: true, had: true }, storage);
			return show(true, others);
		}
		if (record?.on && deps.environment().permission === 'granted') {
			await subscribe(user);
			return show(true, others);
		}
		// Left behind by another account: its messages must not come here any more
		if (subscription && !record?.on) await subscription.unsubscribe().catch(() => {});
		show(false, others);
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		sync(): Promise<void> {
			next ??= inTurn(() => {
				next = null;
				return sync().catch(() => show(false));
			});
			return next;
		},

		/** Has to be called in the click itself: Safari only lets the question come from there, nothing may be awaited before it. */
		async enable(): Promise<void> {
			const user = deps.user();
			if (!user) throw new Error(t`Bitte zuerst anmelden.`);
			const environment = deps.environment();
			const hurdle = hurdleOf(wayFor(environment, false));
			if (hurdle) throw new Error(hurdle);
			const { permission } = environment;
			const answer = permission === 'granted' ? permission : await deps.ask();
			// Wanted from now on, whatever comes: Chrome lets the question run out on Android, a block can
			// be lifted, the connection comes back. Then it goes on by itself (sync).
			writeRecord({ ...readRecord(user, storage), owner: user, on: true }, storage);
			if (answer !== 'granted') show(false);
			if (answer === 'denied' && environment.app) throw new Error(t`Das Gerät blockiert Meldungen von Fulmio. Wie du sie erlaubst, steht im Menü von Fulmio unter „Benachrichtigungen“.`);
			if (answer === 'denied') throw new Error(t`Der Browser blockiert Meldungen für diese Seite. Wie du sie erlaubst, steht im Menü von Fulmio unter „Benachrichtigungen“.`);
			if (answer !== 'granted') throw new Error(t`Die Abfrage wurde ohne Antwort geschlossen. Ohne „Zulassen“ kommt nichts an.`);
			await inTurn(async () => {
				const { endpoint } = await subscribe(user);
				const devices = await deps.devices();
				show(true, devices ? othersOf(devices, endpoint) : view.others);
			});
		},

		disable: () =>
			inTurn(async () => {
				const user = deps.user();
				if (user) writeRecord({ owner: user, on: false }, storage);
				const subscription = await current();
				await subscription?.unsubscribe().catch(() => {});
				// Without the server it is over all the same: the push service refuses what comes for it
				if (subscription) await deps.signOff(subscription.endpoint).catch(() => {});
				show(false);
			}),

		/** Before signing out: nothing of this account may come here any more. The record stays, signing in again brings push back. */
		async release(): Promise<void> {
			const subscription = await current();
			if (!subscription) return;
			await Promise.all([deps.signOff(subscription.endpoint).catch(() => {}), subscription.unsubscribe().catch(() => {})]);
		},

		/** Sends a message through the whole chain and waits for it. */
		async test(newMark: () => string = () => crypto.randomUUID()): Promise<TestResult> {
			const user = deps.user();
			if (!user) return 'failed';
			let subscription = (await current()) ?? (await inTurn(() => subscribe(user)));
			for (let attempt = 0; attempt < 2; attempt++) {
				const mark = newMark();
				const arrived = deps.arrival(mark);
				const answer = await deps.test(subscription.endpoint, mark);
				if (!answer.configured) return 'unconfigured';
				if (answer.accepted) return (await arrived) ? 'arrived' : 'sent';
				if (!answer.gone || attempt > 0) return 'failed';
				// The push service has forgotten it: a new one, and once more
				const old = subscription;
				subscription = await inTurn(async () => {
					await old.unsubscribe().catch(() => {});
					return subscribe(user);
				});
			}
			return 'failed';
		}
	};
}

export type PushDevice = ReturnType<typeof createPushDevice>;
