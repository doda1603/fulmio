/**
 * Messages in the apps. They arrive in PushService.java and NotificationService.swift, not in a service
 * worker, but the page finds them under the names of the browser: `Notification`, `PushManager` and
 * `navigator.serviceWorker`. So lib/push/ does not know the difference.
 *
 * In an app built without push (mobile/README.md) nothing of that appears. Then the way is `app` (way.ts).
 */
import type { PushRegistration } from '../push/device';
import type { WorkerMessage } from '../pwa/pushWorker';
import type { FulmioPlugin, NativeSubscription } from './bridge';

export type PushSystem = Pick<FulmioPlugin, 'pushState' | 'askForPush' | 'pushSubscription' | 'subscribePush' | 'unsubscribePush' | 'shownNotices' | 'closeNotice' | 'addListener'>;

/** A message on the screen of the phone, as far as lib/push/notices.ts looks at it */
type ShownNotice = Pick<Notification, 'tag' | 'data' | 'close'>;

export interface PushNames {
	Notification: Pick<typeof Notification, 'permission' | 'requestPermission'>;
	PushManager: object;
	serviceWorker: EventTarget & {
		controller: null;
		ready: Promise<PushRegistration>;
		getRegistration: () => Promise<PushRegistration & { getNotifications: () => Promise<ShownNotice[]> }>;
	};
}

/** What the page finds instead of the browser's, null where the app cannot have messages. `returned` is called whenever somebody comes back to the app. */
export async function pushNames(system: PushSystem, onReturn: (returned: () => void) => void): Promise<PushNames | null> {
	const state = await system.pushState().catch(() => null);
	if (!state?.available) return null;
	let { permission } = state;

	const asBrowser = ({ endpoint, p256dh, auth }: NativeSubscription) =>
		({
			endpoint,
			toJSON: () => ({ endpoint, keys: { p256dh, auth } }),
			unsubscribe: () => system.unsubscribePush().then(() => true)
		}) as unknown as PushSubscription;

	const registration = {
		pushManager: {
			async getSubscription() {
				const { subscription } = await system.pushSubscription();
				return subscription ? asBrowser(subscription) : null;
			},
			async subscribe() {
				const { subscription } = await system.subscribePush();
				if (!subscription) throw new Error('no subscription');
				return asBrowser(subscription);
			}
		},
		async getNotifications() {
			const { notices } = await system.shownNotices();
			return notices.map(({ tag, at }) => ({ tag, data: { at }, close: () => void system.closeNotice({ tag, at }) }));
		}
	};

	const worker = new EventTarget();
	const tell = (data: WorkerMessage) => worker.dispatchEvent(new MessageEvent('message', { data }));
	let listening = false;
	const serviceWorker = Object.assign(worker, {
		controller: null,
		ready: Promise.resolve(registration),
		getRegistration: async () => registration,
		/** Somebody may have opened the app by tapping on a message: that one waits until the page listens. */
		addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
			EventTarget.prototype.addEventListener.apply(worker, args);
			if (listening || args[0] !== 'message') return;
			listening = true;
			void system.addListener('pushOpened', ({ url }) => tell({ type: 'OPEN', url }));
			void system.addListener('pushArrived', ({ mark }) => tell({ type: 'PUSH_TEST', mark }));
			void system.addListener('pushChanged', () => tell({ type: 'PUSH_CHANGED' }));
		}
	});

	// Forbidden or allowed in the settings of the device meanwhile
	onReturn(async () => {
		const now = await system.pushState().catch(() => null);
		if (!now || now.permission === permission) return;
		permission = now.permission;
		tell({ type: 'PUSH_CHANGED' });
	});

	return {
		Notification: {
			get permission() {
				return permission;
			},
			async requestPermission() {
				({ permission } = await system.askForPush());
				return permission;
			}
		},
		PushManager: class {},
		serviceWorker
	};
}
