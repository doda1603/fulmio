import { describe, expect, it } from 'vitest';
import { API_FILE_TIMEOUT_MS, API_SLOW_TIMEOUT_MS, API_TIMEOUT_MS, apiTimeoutMs } from './apiTimeout';

const API = 'https://superapp-backend-2zm5.onrender.com/api';

describe('apiTimeoutMs', () => {
	it('gibt jeder Anfrage an die eigene API eine Grenze', () => {
		expect(apiTimeoutMs(`${API}/auth/me`, API)).toBe(API_TIMEOUT_MS);
		expect(apiTimeoutMs(`${API}/shopping-list?list_id=1`, API)).toBe(API_TIMEOUT_MS);
		expect(apiTimeoutMs(`${API}/finance-plan/version`, API)).toBe(API_TIMEOUT_MS);
	});

	it('lässt Uploads und Dateien länger laufen', () => {
		expect(apiTimeoutMs(`${API}/crew/channels/1/photos/upload`, API)).toBe(API_SLOW_TIMEOUT_MS);
		expect(apiTimeoutMs(`${API}/auth/delete-account`, API)).toBe(API_SLOW_TIMEOUT_MS);
		expect(apiTimeoutMs(`${API}/crew/files/1`, API)).toBe(API_FILE_TIMEOUT_MS);
		expect(apiTimeoutMs(`${API}/crew/admin/files/1`, API)).toBe(API_FILE_TIMEOUT_MS);
		expect(apiTimeoutMs(`${API}/crew/channels/files/messages`, API)).toBe(API_TIMEOUT_MS);
	});

	it('lässt fremde Adressen in Ruhe', () => {
		expect(apiTimeoutMs('https://api.open-meteo.com/v1/forecast?x=1', API)).toBeNull();
		expect(apiTimeoutMs('https://superapp-backend-2zm5.onrender.com/apiother/x', API)).toBeNull();
		expect(apiTimeoutMs(`${API}/x`, '')).toBeNull();
	});

	it('funktioniert mit lokaler API', () => {
		expect(apiTimeoutMs('http://localhost:8089/api/auth/me', 'http://localhost:8089/api')).toBe(API_TIMEOUT_MS);
	});
});
