import { beforeEach, expect, it } from 'vitest';
import { mayOffer, readRecord, refuseOffer, writeRecord } from './record';

const DAY = 24 * 60 * 60 * 1000;
beforeEach(() => localStorage.clear());

it('a record counts only for its account', () => {
	writeRecord({ owner: 'anna', on: true });
	expect(readRecord('anna')?.on).toBe(true);
	expect(readRecord('ben')).toBeNull();
	localStorage.setItem('push_device', '{kaputt');
	expect(readRecord('anna')).toBeNull();
});

it('asks less and less, and then never again', () => {
	expect(mayOffer('anna', 0)).toBe(true);
	refuseOffer('anna', 0);
	expect(mayOffer('anna', 13 * DAY)).toBe(false);
	expect(mayOffer('anna', 14 * DAY)).toBe(true);
	refuseOffer('anna', 14 * DAY);
	expect(mayOffer('anna', 100 * DAY)).toBe(false);
	expect(mayOffer('anna', 104 * DAY)).toBe(true);
	refuseOffer('anna', 104 * DAY);
	expect(mayOffer('anna', 5000 * DAY)).toBe(false);
	expect(mayOffer('ben', 0)).toBe(true);
});
