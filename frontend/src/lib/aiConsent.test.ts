import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_NOTICES, CONSENT_VERSIONS, giveConsent, loadConsents, withdrawConsent } from './aiConsent';

afterEach(() => vi.unstubAllGlobals());

const answers = (status: number, body: unknown) => {
	const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
	vi.stubGlobal('fetch', fetch);
	return fetch;
};

describe('Einwilligung für KI', () => {
	it('kennt dieselben Dienste und Fassungen wie der Server', () => {
		const go = readFileSync(resolve(process.cwd(), '../backend/internal/models/ai_consent.go'), 'utf8');
		const names = Object.fromEntries([...go.matchAll(/(AIService\w+)\s*=\s*"(\w+)"/g)].map((m) => [m[1], m[2]]));
		const list = go.match(/aiConsentVersions = map\[string\]int\{([^}]*)\}/)?.[1] ?? '';
		expect(Object.fromEntries([...list.matchAll(/(\w+): (\d+)/g)].map((m) => [names[m[1]], Number(m[2])]))).toEqual(CONSENT_VERSIONS);
	});

	it('nennt für jeden Dienst, was wohin geht und was ohne Zustimmung fehlt', () => {
		for (const notice of Object.values(AI_NOTICES)) {
			expect(notice.sends.length).toBeGreaterThan(1);
			expect(notice.to).toMatch(/OpenRouter/);
			expect(notice.without).not.toBe('');
		}
	});

	it('schickt mit, welcher Text gelesen wurde', async () => {
		const fetch = answers(200, { given: [{ service: 'crew', version: 1, given_at: '2026-12-28T20:00:00Z' }] });
		expect(await giveConsent('crew')).toHaveLength(1);
		expect(fetch.mock.calls[0][0]).toMatch(/\/ai\/consent\/crew$/);
		expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'PUT', body: JSON.stringify({ version: CONSENT_VERSIONS.crew }) });
		await withdrawConsent('crew');
		expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'DELETE' });
	});

	it('sagt, was nicht ging, und hält eine Störung nie für eine Zustimmung', async () => {
		answers(409, { error: 'Der Text hat sich geändert.' });
		await expect(giveConsent('crew')).rejects.toThrow('Der Text hat sich geändert.');
		answers(503, { error: 'offline' });
		await expect(loadConsents()).rejects.toThrow('Keine Verbindung');
	});
});
