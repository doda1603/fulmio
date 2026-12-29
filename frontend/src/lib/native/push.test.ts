import { describe, expect, it, vi } from 'vitest';
import { createNotices } from '../push/notices';
import { pushNames, type PushSystem } from './push';

const PHONE = { endpoint: 'fcm:cXyZ_0123456789-abcDEF', p256dh: 'key', auth: 'secret' };

function setup(change: { pushState?: () => Promise<never> | Promise<{ available: boolean; permission: string }> } = {}) {
	const heard = new Map<string, (data: never) => void>();
	let subscription: typeof PHONE | undefined;
	const system = {
		pushState: vi.fn(async () => ({ available: true, permission: 'default' as NotificationPermission })),
		askForPush: vi.fn(async () => ({ available: true, permission: 'granted' as NotificationPermission })),
		pushSubscription: vi.fn(async () => ({ subscription })),
		subscribePush: vi.fn(async () => ({ subscription: (subscription = PHONE) })),
		unsubscribePush: vi.fn(async () => void (subscription = undefined)),
		shownNotices: vi.fn(async () => ({ notices: [{ tag: 'crew-1', at: 7 }, { tag: 'weather-report', at: 8 }] })),
		closeNotice: vi.fn(async () => {}),
		addListener: vi.fn(async (event: string, then: (data: never) => void) => (heard.set(event, then), { remove: async () => {} })),
	};
	Object.assign(system, change);
	let comeBack = () => {};
	const names = pushNames(system as unknown as PushSystem, (returned) => (comeBack = returned));
	return { system, names, tell: (event: string, data: object = {}) => heard.get(event)!(data as never), comeBack: () => comeBack() };
}

describe('pushNames', () => {
	it('gives the page nothing on iOS and in an app without Firebase', async () => {
		expect(await setup({ pushState: async () => Promise.reject(new Error('not implemented on ios')) }).names).toBeNull();
		expect(await setup({ pushState: async () => ({ available: false, permission: 'default' }) }).names).toBeNull();
	});

	it('asks, signs up and off like a browser', async () => {
		const names = (await setup().names)!;
		expect(names.Notification.permission).toBe('default');
		expect(await names.Notification.requestPermission()).toBe('granted');
		expect(names.Notification.permission).toBe('granted');
		const { pushManager } = await names.serviceWorker.getRegistration();
		expect(await pushManager.getSubscription()).toBeNull();
		const subscription = await pushManager.subscribe({ userVisibleOnly: true });
		expect(subscription.toJSON()).toEqual({ endpoint: PHONE.endpoint, keys: { p256dh: 'key', auth: 'secret' } });
		expect((await pushManager.getSubscription())?.endpoint).toBe(PHONE.endpoint);
		await subscription.unsubscribe();
		expect(await pushManager.getSubscription()).toBeNull();
	});

	it('only takes the tapped message from the system once the page listens', async () => {
		const { system, names, tell } = setup();
		const { serviceWorker } = (await names)!;
		expect(system.addListener).not.toHaveBeenCalled();
		const said: unknown[] = [];
		serviceWorker.addEventListener('message', (event) => said.push((event as MessageEvent).data));
		serviceWorker.addEventListener('message', () => {});
		expect(system.addListener).toHaveBeenCalledTimes(3);
		tell('pushOpened', { url: '/crew?c=1' });
		tell('pushArrived', { mark: 'm' });
		tell('pushChanged');
		expect(said).toEqual([{ type: 'OPEN', url: '/crew?c=1' }, { type: 'PUSH_TEST', mark: 'm' }, { type: 'PUSH_CHANGED' }]);
	});

	it('notices when somebody has changed it in the settings of the phone', async () => {
		const { system, names, comeBack } = setup();
		const { serviceWorker, Notification } = (await names)!;
		const changed = vi.fn();
		serviceWorker.addEventListener('message', changed);
		comeBack();
		await vi.waitFor(() => expect(system.pushState).toHaveBeenCalledTimes(2));
		expect(changed).not.toHaveBeenCalled();
		system.pushState.mockResolvedValue({ available: true, permission: 'denied' });
		comeBack();
		await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
		expect(Notification.permission).toBe('denied');
	});

	it('closes what has been read, and exactly that message', async () => {
		const { system, names } = setup();
		const { serviceWorker } = (await names)!;
		const shown = async () => (await (await serviceWorker.getRegistration()).getNotifications()) as unknown as Notification[];
		await createNotices({ ask: async () => ({ count: 0, tags: [] }), shown, badge: () => {} }).refresh();
		expect(system.closeNotice.mock.calls).toEqual([[{ tag: 'crew-1', at: 7 }]]);
	});
});
