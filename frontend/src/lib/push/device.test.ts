import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPushDevice, type PushDeviceDeps, type StoredDevice } from './device';
import { readRecord, writeRecord } from './record';
import type { PushEnvironment } from './way';

beforeEach(() => localStorage.clear());

/** A browser, a push service and a server, small enough to look into. */
function world({ permission = 'granted' as NotificationPermission, user = 'anna' as string | null } = {}) {
	const state = {
		user,
		permission,
		answer: 'granted' as NotificationPermission,
		key: new Uint8Array([1, 2, 3]),
		local: null as { endpoint: string; key: Uint8Array } | null,
		server: [] as (StoredDevice & { owner: string })[],
		reachable: true,
		/** Endpoints the push service does not know any more */
		dead: new Set<string>(),
		arrives: true,
		made: 0
	};
	const handle = () =>
		state.local && {
			endpoint: state.local.endpoint,
			options: { applicationServerKey: state.local.key.slice().buffer },
			toJSON: () => ({ endpoint: state.local!.endpoint, keys: { p256dh: 'p', auth: 'a' } }),
			unsubscribe: async () => {
				state.local = null;
				return true;
			}
		};
	const reach = () => {
		if (!state.reachable) throw new Error('Keine Verbindung');
	};
	const deps = {
		user: () => state.user,
		environment: (): PushEnvironment => ({ supported: true, permission: state.permission, standalone: false, app: false, platform: 'desktop', browser: 'chrome', mac: true }),
		registration: async () => ({
			pushManager: {
				getSubscription: async () => handle() as unknown as PushSubscription,
				subscribe: async () => {
					state.local = { endpoint: `e${++state.made}`, key: state.key };
					return handle() as unknown as PushSubscription;
				}
			}
		}),
		ask: vi.fn(async () => (state.permission = state.answer)),
		devices: async () => (state.reachable ? state.server.filter((d) => d.owner === state.user) : null),
		publicKey: async () => {
			reach();
			return state.key as Uint8Array<ArrayBuffer>;
		},
		signUp: vi.fn(async ({ endpoint }: PushSubscriptionJSON) => {
			reach();
			state.server = [...state.server.filter((d) => d.endpoint !== endpoint), { id: endpoint!, endpoint: endpoint!, enabled: true, owner: state.user! }];
		}),
		signOff: vi.fn(async (endpoint: string) => {
			reach();
			state.server = state.server.filter((d) => !(d.endpoint === endpoint && d.owner === state.user));
		}),
		test: async (endpoint: string) => ({ configured: true, accepted: !state.dead.has(endpoint), gone: state.dead.has(endpoint) }),
		arrival: async () => state.arrives
	} satisfies PushDeviceDeps;
	return { state, deps, device: createPushDevice(deps) };
}

describe('enable', () => {
	it('asks right in the click, before anything else', () => {
		const { device, deps } = world({ permission: 'default' });
		void device.enable();
		expect(deps.ask).toHaveBeenCalledTimes(1);
	});

	it('signs this device up and names the others', async () => {
		const { device, state } = world({ permission: 'default' });
		state.server = [{ id: 'mac', endpoint: 'mac', owner: 'anna' }, { id: 'alt', endpoint: 'alt', enabled: false, owner: 'anna' }];
		await device.enable();
		expect(device.getView()).toMatchObject({ way: 'on', lost: false });
		expect(device.getView().others.map((d) => d.id)).toEqual(['mac']);
		expect(readRecord('anna')).toMatchObject({ on: true, had: true });
	});

	it('goes on by itself once an unanswered question is answered after all', async () => {
		const { device, state } = world({ permission: 'default' });
		state.answer = 'default';
		await expect(device.enable()).rejects.toThrow('ohne Antwort');
		expect(device.getView().way).toBe('off');
		state.permission = 'granted';
		await device.sync();
		expect(device.getView().way).toBe('on');
	});

	it('shows the way out once the browser blocks, and goes on after it', async () => {
		const { device, state } = world({ permission: 'default' });
		state.answer = 'denied';
		await expect(device.enable()).rejects.toThrow('blockiert');
		expect(device.getView()).toMatchObject({ way: 'blocked', lost: false });
		state.permission = 'granted';
		await device.sync();
		expect(device.getView().way).toBe('on');
	});

	it('catches up on a sign-up the server never got', async () => {
		const { device, state } = world();
		state.reachable = false;
		await expect(device.enable()).rejects.toThrow('Keine Verbindung');
		state.reachable = true;
		await device.sync();
		expect(state.server).toHaveLength(1);
		expect(device.getView().way).toBe('on');
	});
});

describe('sync', () => {
	it('gets a lost subscription back, without a question', async () => {
		const { device, deps, state } = world();
		await device.enable();
		state.local = null;
		state.server = [];
		await device.sync();
		expect(device.getView()).toMatchObject({ way: 'on', lost: false });
		expect(state.server.map((d) => d.endpoint)).toEqual(['e2']);
		expect(deps.ask).not.toHaveBeenCalled();
	});

	it('takes over devices from before this record existed', async () => {
		const { device, state } = world();
		state.local = { endpoint: 'old', key: state.key };
		state.server = [{ id: 'old', endpoint: 'old', owner: 'anna' }];
		await device.sync();
		expect(device.getView().way).toBe('on');
		expect(readRecord('anna')).toMatchObject({ on: true, had: true });
	});

	it('ends what another account has left behind', async () => {
		const { device, state } = world();
		await device.enable();
		state.user = 'ben';
		await device.sync();
		expect(state.local).toBeNull();
		expect(device.getView()).toMatchObject({ way: 'off', lost: false });
	});

	it('stays silent when another device has said so', async () => {
		const { device, state, deps } = world();
		await device.enable();
		state.server[0].enabled = false;
		await device.sync();
		await device.sync();
		expect(device.getView()).toMatchObject({ way: 'off', lost: false });
		expect(state.server).toEqual([]);
		expect(deps.signUp).toHaveBeenCalledTimes(1);
	});

	it('takes a new subscription for a new key of the server', async () => {
		const { device, state } = world();
		await device.enable();
		state.key = new Uint8Array([9, 9, 9]);
		state.server = [];
		await device.sync();
		expect(state.local).toMatchObject({ endpoint: 'e2', key: state.key });
	});

	it('changes nothing without the server', async () => {
		const { device, state } = world();
		await device.enable();
		state.reachable = false;
		await device.sync();
		expect(device.getView().way).toBe('on');
		expect(state.local?.endpoint).toBe('e1');
	});

	it('says that push got lost when the permission is gone', async () => {
		const { device, state } = world();
		await device.enable();
		state.permission = 'default';
		state.local = null;
		await device.sync();
		expect(device.getView()).toMatchObject({ way: 'off', lost: true });
	});

	it('does nothing for nobody', async () => {
		const { device } = world({ user: null });
		await device.sync();
		expect(device.getView().way).toBeNull();
	});
});

it('does not wait forever for a browser without a push service', async () => {
	vi.useFakeTimers();
	const { deps } = world();
	writeRecord({ owner: 'anna', on: true, had: true });
	const device = createPushDevice({ ...deps, registration: async () => ({ pushManager: { getSubscription: () => new Promise(() => {}), subscribe: () => new Promise(() => {}) } }) });
	const done = device.sync();
	await vi.advanceTimersByTimeAsync(6000);
	await done;
	vi.useRealTimers();
	// Off, but nobody claims that it got lost, and nothing was touched
	expect(device.getView()).toMatchObject({ way: 'off', lost: false });
	expect(deps.signUp).not.toHaveBeenCalled();
});

it('is over after switching off, also at the next start', async () => {
	const { device, state } = world();
	await device.enable();
	await device.disable();
	await device.sync();
	expect(device.getView()).toMatchObject({ way: 'off', lost: false });
	expect(state).toMatchObject({ local: null, server: [] });
});

it('ends with signing out and comes back with signing in', async () => {
	const { device, state } = world();
	await device.enable();
	await device.release();
	expect(state).toMatchObject({ local: null, server: [] });
	await device.sync();
	expect(device.getView().way).toBe('on');
});

it('signs out here even if the server does not answer', async () => {
	const { device, state } = world();
	await device.enable();
	state.reachable = false;
	await device.release();
	expect(state.local).toBeNull();
});

describe('test', () => {
	it('tells whether the message has arrived', async () => {
		const { device, state } = world();
		await device.enable();
		expect(await device.test()).toBe('arrived');
		state.arrives = false;
		expect(await device.test()).toBe('sent');
	});

	it('repairs a device the push service has forgotten', async () => {
		const { device, state } = world();
		await device.enable();
		state.dead.add('e1');
		expect(await device.test()).toBe('arrived');
		expect(state.local?.endpoint).toBe('e2');
	});

	it('gives up after one repair', async () => {
		const { device, state } = world();
		await device.enable();
		state.dead.add('e1').add('e2');
		expect(await device.test()).toBe('failed');
		expect(state.made).toBe(2);
	});
});

it('tells everybody who listens', async () => {
	const { device } = world();
	const heard = vi.fn();
	const stop = device.subscribe(heard);
	await device.sync();
	expect(heard).toHaveBeenCalled();
	stop();
	heard.mockClear();
	await device.sync();
	expect(heard).not.toHaveBeenCalled();
	writeRecord({ owner: 'anna', on: false });
});
