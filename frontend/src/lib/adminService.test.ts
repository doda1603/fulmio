import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminService } from './adminService';

const answer = (body: string, status: number) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
const create = () => adminService.createUser('anna', 'lang genug', false);

afterEach(() => vi.unstubAllGlobals());

describe('Fehler im Adminbereich', () => {
	it('kommen in den Worten des Servers, wenn er in der Sprache auf dem Bildschirm antwortet', async () => {
		answer(JSON.stringify({ error: 'Benutzername ist bereits vergeben', lang: 'de' }), 409);
		await expect(create()).rejects.toThrow('Benutzername ist bereits vergeben');
		answer(JSON.stringify({ error: 'This username is already taken', lang: 'en' }), 409);
		await expect(create()).rejects.toThrow('Fehler beim Erstellen des Benutzers');
	});

	it('zeigen nie die Seite eines Servers dazwischen', async () => {
		answer('<html><body>502 Bad Gateway</body></html>', 502);
		await expect(create()).rejects.toThrow('Fehler beim Erstellen des Benutzers');
	});
});
