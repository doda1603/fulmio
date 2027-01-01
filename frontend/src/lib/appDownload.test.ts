import { afterEach, expect, it, vi } from 'vitest';
import { androidApp } from './appDownload';

afterEach(() => vi.unstubAllGlobals());

const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

it('nennt die Fassung, die der Server ausliefert', async () => {
	answer({ ios: {}, android: { newest: '99.0.0' }, direct: { newest: '10.53.0', size: 5_000_000, sha256: 'ab' } });
	expect(await androidApp()).toEqual({ version: '10.53.0', size: 5_000_000, url: expect.stringMatching(/\/api\/app\/android\/fulmio\.apk$/) as string });
});

it('kennt Server ohne eigene App und unterscheidet das von einer Störung', async () => {
	answer({ ios: {}, android: {} });
	expect(await androidApp()).toBeNull();
	answer({ error: 'offline' }, 503);
	await expect(androidApp()).rejects.toThrow();
});
