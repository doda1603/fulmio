import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The language a page starts in, on a device whose browser is set to English */
async function startsIn(): Promise<string> {
	vi.resetModules();
	return (await import('./language')).language;
}

describe('the language at the start, in an English browser', () => {
	beforeEach(() => {
		localStorage.clear();
		vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US', 'en']);
	});
	afterEach(() => vi.restoreAllMocks());

	it('is that of the browser as long as nobody is known', async () => {
		expect(await startsIn()).toBe('en');
	});

	it('is that of the account that is signed in, even if the device never stored one', async () => {
		localStorage.setItem('current_user', JSON.stringify({ username: 'anna', language: 'de' }));
		expect(await startsIn()).toBe('de');
		// Kept from before accounts had a language: everything was German
		localStorage.setItem('current_user', JSON.stringify({ username: 'anna' }));
		expect(await startsIn()).toBe('de');
	});

	it('is what was chosen here in the first place', async () => {
		localStorage.setItem('current_user', JSON.stringify({ username: 'anna', language: 'de' }));
		localStorage.setItem('language', 'en');
		expect(await startsIn()).toBe('en');
	});

	it('does not fail over a broken entry', async () => {
		localStorage.setItem('current_user', '{');
		expect(await startsIn()).toBe('en');
	});
});
