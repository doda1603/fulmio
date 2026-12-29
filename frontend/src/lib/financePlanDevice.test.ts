import { describe, expect, it, vi } from 'vitest';
import { clearFinancePlanDevice, readDevicePlan } from './financePlanDevice';

function memoryStorage(entries: Record<string, string> = {}): Storage {
	const map = new Map(Object.entries(entries));
	return {
		get length() {
			return map.size;
		},
		key: (i: number) => [...map.keys()][i] ?? null,
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, String(v)),
		removeItem: (k: string) => void map.delete(k),
		clear: () => map.clear()
	};
}

describe('clearFinancePlanDevice', () => {
	it('removes what the page keeps per account and its key database, nothing else', () => {
		const storage = memoryStorage({
			'finanzplan:daten:superapp:u1': '{"data":{}}',
			'finanzplan:daten:superapp:u2': '{"data":{}}',
			'finanzplan:superapp-meta:u1': '{}',
			'finanzplan:theme': 'dunkel',
			auth_token: 't'
		});
		const deleteDatabase = vi.fn();
		clearFinancePlanDevice(storage, { deleteDatabase } as unknown as IDBFactory);
		expect(storage.length).toBe(2);
		expect(storage.getItem('finanzplan:theme')).toBe('dunkel');
		expect(storage.getItem('finanzplan:daten:superapp:u1')).toBeNull();
		expect(storage.getItem('finanzplan:superapp-meta:u1')).toBeNull();
		expect(deleteDatabase).toHaveBeenCalledWith('finanzplan');
	});
});

describe('readDevicePlan', () => {
	it('reads the plain copy and the plan state of one account', () => {
		const storage = memoryStorage({
			'finanzplan:daten:superapp:u1': '{"unsynced":true,"data":{"szenarien":[]}}',
			'finanzplan:superapp-meta:u1': '{"planId":"p1","version":7,"salt":"s","iter":600000}',
			'finanzplan:daten:superapp:u2': '{"unsynced":false,"data":{"x":1}}'
		});
		expect(readDevicePlan('u1', storage)).toEqual({ data: { szenarien: [] }, unsynced: true, planId: 'p1', version: 7 });
		expect(readDevicePlan('u2', storage)).toEqual({ data: { x: 1 }, unsynced: false, planId: null, version: 0 });
	});

	it('knows nothing without an account, a copy or readable JSON', () => {
		const storage = memoryStorage({ 'finanzplan:daten:superapp:u1': '{kaputt', 'finanzplan:daten:superapp:u3': '{"data":null}' });
		expect(readDevicePlan('', storage)).toBeNull();
		expect(readDevicePlan('u1', storage)).toBeNull();
		expect(readDevicePlan('u2', storage)).toBeNull();
		expect(readDevicePlan('u3', storage)).toBeNull();
	});
});
