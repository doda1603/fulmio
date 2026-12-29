import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Server that only answers when the test says so */
function sleepingServer() {
	const calls: { url: string; auth: string | null; answer: (status: number, body: unknown) => void }[] = [];
	vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
		new Promise<Response>((resolve) => calls.push({ url, auth: new Headers(init?.headers).get('Authorization'), answer: (status, body) => resolve(new Response(JSON.stringify(body), { status })) }))
	);
	return calls;
}

describe('Abmelden', () => {
	beforeEach(() => {
		vi.resetModules();
		localStorage.setItem('auth_token', 'old');
		localStorage.setItem('current_user', JSON.stringify({ id: 'anna', username: 'anna' }));
		localStorage.setItem('shopping_last_list_id', 'l1');
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		localStorage.clear();
	});

	it('leert das Gerät, ohne auf einen schlafenden Server zu warten', async () => {
		const calls = sleepingServer();
		const { authService } = await import('./authService');
		await authService.logout();
		expect(localStorage.getItem('auth_token')).toBeNull();
		expect(localStorage.getItem('shopping_last_list_id')).toBeNull();
		expect(calls.filter((call) => call.url.endsWith('/auth/logout')).map((call) => call.auth)).toEqual(['Bearer old']);
	});

	it('beginnt eine neue Sitzung erst, wenn die alte beendet ist, sonst endete sie gleich mit', async () => {
		const calls = sleepingServer();
		const { authService } = await import('./authService');
		await authService.logout();
		const sent = (path: string) => calls.filter((call) => call.url.endsWith(path));
		const login = authService.login({ username: 'anna', password: 'x' });
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(sent('/auth/login')).toHaveLength(0);
		sent('/auth/logout')[0].answer(200, {});
		await vi.waitFor(() => expect(sent('/auth/login')).toHaveLength(1));
		sent('/auth/login')[0].answer(200, { token: 'new', user: { id: 'anna', username: 'anna' } });
		await login;
		expect(localStorage.getItem('auth_token')).toBe('new');
	});
});
