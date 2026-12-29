import { beforeEach, describe, expect, it, vi } from 'vitest';
import { afterBackendWake, resetBackendWake, trackBackendContact } from './backendWake';

function deferred() {
	let resolve!: (value?: unknown) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('afterBackendWake', () => {
	beforeEach(() => resetBackendWake());

	it('startet sofort, solange kein erster Kontakt läuft', () => {
		const start = vi.fn(async () => 1);
		void afterBackendWake(start);
		expect(start).toHaveBeenCalledTimes(1);
	});

	it('wartet auf die erste Antwort und startet danach ohne Umweg', async () => {
		const first = deferred();
		trackBackendContact(first.promise);
		const start = vi.fn(async () => 'radar');
		const result = afterBackendWake(start);
		await Promise.resolve();
		expect(start).not.toHaveBeenCalled();
		first.resolve();
		await expect(result).resolves.toBe('radar');

		// The server is awake: another request for the session no longer holds anything up
		trackBackendContact(deferred().promise);
		const next = vi.fn(async () => 1);
		void afterBackendWake(next);
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('gibt die Anfragen auch frei, wenn der erste Kontakt scheitert', async () => {
		const first = deferred();
		trackBackendContact(first.promise);
		const start = vi.fn(async () => 1);
		const result = afterBackendWake(start);
		first.reject(new TypeError('Failed to fetch'));
		await expect(result).resolves.toBe(1);

		// The server has never answered, the next attempt counts as the first contact again
		const second = deferred();
		trackBackendContact(second.promise);
		const later = vi.fn(async () => 2);
		const laterResult = afterBackendWake(later);
		await Promise.resolve();
		expect(later).not.toHaveBeenCalled();
		second.resolve();
		await expect(laterResult).resolves.toBe(2);
	});
});
