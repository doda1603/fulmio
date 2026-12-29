import { get } from './store';
import { beforeEach, describe, expect, it } from 'vitest';
import { INVITE_STORAGE_KEY, endInviteMode, hideInviteToken, inviteActive, readInviteToken } from './inviteSession';

describe('invite token', () => {
	beforeEach(() => {
		sessionStorage.clear();
		history.replaceState(null, '', '/crew?invite=abc&x=1#unten');
	});

	it('leaves the address bar but survives a reload', () => {
		expect(readInviteToken()).toBe('abc');
		hideInviteToken();
		expect(location.pathname + location.search + location.hash).toBe('/crew?x=1#unten');
		expect(readInviteToken()).toBe('abc');
	});

	it('keeps the state of the router', () => {
		history.replaceState({ page: 1 }, '');
		hideInviteToken();
		expect(history.state).toEqual({ page: 1 });
	});

	it('is gone once somebody is signed in', () => {
		readInviteToken();
		inviteActive.set(true);
		endInviteMode();
		expect(sessionStorage.getItem(INVITE_STORAGE_KEY)).toBeNull();
		expect(location.search).toBe('?x=1');
		expect(get(inviteActive)).toBe(false);
	});
});
