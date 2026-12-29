import { expect, it, vi } from 'vitest';
import { isDone, showBadge } from './notices';

it('closes only what it knows to be dealt with', () => {
	const waiting = ['crew-1', 'crew-voice-1', 'crew-invitation-s'];
	const done = (tag: string, calls = true) => isDone(tag, waiting, calls);
	expect(['crew-1', 'crew-voice-1', 'crew-invitation-s'].some((tag) => done(tag))).toBe(false);
	expect(['crew-2', 'crew-voice-2', 'crew-invitation-t', 'crew-request-u'].every((tag) => done(tag))).toBe(true);
	// Other modules, and a yes to an own request
	expect(['', 'push-test', 'warning-1', 'crew-accepted-9'].some((tag) => done(tag))).toBe(false);
	// A push message knows nothing of conversations
	expect(done('crew-voice-2', false)).toBe(false);
	expect(done('crew-2', false)).toBe(true);
	// and has the tags cut short, so that many fit into it
	expect(isDone('crew-0a1b2c3d-1111-2222', ['crew-0a1b2c3d'], false)).toBe(false);
	expect(isDone('crew-0a1b2c3e-1111-2222', ['crew-0a1b2c3d'], false)).toBe(true);
});

it('puts the number on the icon where there is one', async () => {
	const badging = { setAppBadge: vi.fn(async () => {}), clearAppBadge: vi.fn(async () => {}) };
	await showBadge(badging, 4);
	expect(badging.setAppBadge).toHaveBeenCalledWith(4);
	await showBadge(badging, 0);
	expect(badging.clearAppBadge).toHaveBeenCalledTimes(1);
	await expect(showBadge({}, 4)).resolves.toBeUndefined();
	await expect(showBadge({ setAppBadge: () => Promise.reject(new Error('no permission')) }, 1)).resolves.toBeUndefined();
});
