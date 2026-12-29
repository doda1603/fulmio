import { describe, expect, it } from 'vitest';
import {
	activeModuleCount,
	attentionItems,
	countryFlag,
	countryName,
	expiryLabel,
	foldRanking,
	formatDuration,
	formatLastActivity,
	heatOpacity,
	maxUsageCell,
	memoryShare,
	MODULE_TOTAL,
	selectUsers,
	summarizeUsers,
	usageByUser
} from './adminInsights';
import type { AdminInvite, AdminUser, ModulePermissions, SystemStatus } from './adminService';

const now = new Date('2026-10-30T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function user(username: string, overrides: Partial<AdminUser> = {}): AdminUser {
	return { id: username, username, created_at: ago(DAY), updated_at: ago(DAY), ...overrides };
}

function invite(overrides: Partial<AdminInvite>): AdminInvite {
	return {
		id: 'i',
		label: 'Test',
		module_permissions: {} as ModulePermissions,
		max_uses: 1,
		use_count: 0,
		expires_at: null,
		revoked_at: null,
		created_by: 'u',
		created_at: ago(DAY),
		status: 'active',
		used_by: [],
		...overrides
	};
}

describe('formatLastActivity', () => {
	it.each([
		[null, 'Noch nie'],
		[ago(30_000), 'Gerade eben'],
		[ago(5 * MIN), 'vor 5 Min.'],
		[ago(3 * HOUR), 'vor 3 Std.'],
		[ago(30 * HOUR), 'Gestern'],
		[ago(3 * DAY), 'vor 3 Tagen']
	])('%s', (value, text) => {
		expect(formatLastActivity(value, now)).toBe(text);
	});

	it('shows the date for older activity', () => {
		expect(formatLastActivity(ago(20 * DAY), now)).toBe(new Date(ago(20 * DAY)).toLocaleDateString('de-DE'));
	});
});

describe('activeModuleCount', () => {
	it('counts every module without stored permissions', () => {
		expect(activeModuleCount(null)).toBe(MODULE_TOTAL);
	});

	it('ignores unknown keys, so the count never exceeds the total', () => {
		const all = Object.fromEntries(
			['weather', 'courses', 'shopping_list', 'forex', 'consumption_tracker', 'finance_plan', 'crew'].map((k) => [k, true])
		);
		expect(activeModuleCount({ ...all, legacy_module: true } as unknown as ModulePermissions)).toBe(MODULE_TOTAL);
	});

	it('counts only enabled modules', () => {
		expect(activeModuleCount({ weather: true, crew: true, forex: false } as ModulePermissions)).toBe(2);
	});
});

describe('summarizeUsers', () => {
	it('counts activity windows and admins', () => {
		const users = [
			user('a', { last_activity: ago(HOUR), is_admin: true }),
			user('b', { last_activity: ago(3 * DAY) }),
			user('c', { last_activity: ago(40 * DAY) }),
			user('d')
		];
		expect(summarizeUsers(users, now)).toEqual({ total: 4, activeToday: 1, activeWeek: 2, admins: 1 });
	});
});

describe('selectUsers', () => {
	const users = [
		user('Zoe', { last_activity: ago(HOUR) }),
		user('anna', { last_activity: ago(40 * DAY), is_admin: true }),
		user('Mara')
	];

	it('sorts by activity with never-active users last', () => {
		const names = selectUsers(users, { search: '', filter: 'all', sort: 'activity' }, now).map((u) => u.username);
		expect(names).toEqual(['Zoe', 'anna', 'Mara']);
	});

	it('sorts by name regardless of case', () => {
		const names = selectUsers(users, { search: '', filter: 'all', sort: 'name' }, now).map((u) => u.username);
		expect(names).toEqual(['anna', 'Mara', 'Zoe']);
	});

	it('searches case-insensitive', () => {
		expect(selectUsers(users, { search: ' MAR ', filter: 'all', sort: 'name' }, now).map((u) => u.username)).toEqual(['Mara']);
	});

	it('filters admins and inactive users', () => {
		expect(selectUsers(users, { search: '', filter: 'admins', sort: 'name' }, now).map((u) => u.username)).toEqual(['anna']);
		expect(selectUsers(users, { search: '', filter: 'inactive', sort: 'name' }, now).map((u) => u.username)).toEqual(['anna', 'Mara']);
	});

	it('does not reorder the original list', () => {
		const original = [...users];
		selectUsers(users, { search: '', filter: 'all', sort: 'name' }, now);
		expect(users).toEqual(original);
	});
});

describe('usageByUser', () => {
	const stats = {
		period: '7days',
		totals: [],
		per_user: [
			{ user_id: 'a', username: 'Anna', module: 'Wetter', calls: 3 },
			{ user_id: 'b', username: 'Ben', module: 'Wetter', calls: 9 },
			{ user_id: 'a', username: 'Anna', module: 'Kurse', calls: 2 }
		]
	};

	it('groups per user, busiest first', () => {
		const rows = usageByUser(stats);
		expect(rows.map((r) => [r.username, r.total])).toEqual([
			['Ben', 9],
			['Anna', 5]
		]);
		expect(rows[1].modules).toEqual({ Wetter: 3, Kurse: 2 });
		expect(maxUsageCell(rows)).toBe(9);
	});

	it('handles missing data', () => {
		expect(usageByUser(null)).toEqual([]);
		expect(usageByUser({ period: 'x', totals: [], per_user: null as never })).toEqual([]);
		expect(maxUsageCell([])).toBe(1);
	});
});

describe('heatOpacity', () => {
	it('is empty for zero and strongest at the maximum', () => {
		expect(heatOpacity(0, 10)).toBe(0);
		expect(heatOpacity(10, 10)).toBeCloseTo(0.7);
	});

	it('keeps small values visible', () => {
		expect(heatOpacity(1, 1000)).toBeGreaterThan(0.1);
	});
});

describe('foldRanking', () => {
	const rows = [
		{ key: 'a', label: 'A', value: 1 },
		{ key: 'b', label: 'B', value: 9 },
		{ key: 'c', label: 'C', value: 5 },
		{ key: 'd', label: 'D', value: 2 }
	];

	it('sorts and keeps short lists', () => {
		expect(foldRanking(rows, 4).map((r) => r.key)).toEqual(['b', 'c', 'd', 'a']);
	});

	it('folds the tail into one row', () => {
		const folded = foldRanking(rows, 3);
		expect(folded.map((r) => r.label)).toEqual(['B', 'C', '2 weitere']);
		expect(folded[2].value).toBe(3);
	});
});

describe('countryFlag', () => {
	it('builds the flag from the country code', () => {
		expect(countryFlag('de')).toBe('🇩🇪');
	});

	it('falls back for unknown codes', () => {
		expect(countryFlag('XX')).toBe('🌍');
		expect(countryFlag('')).toBe('🌍');
		expect(countryFlag(null)).toBe('🌍');
	});
});

describe('countryName', () => {
	it('nennt das Land auf Deutsch', () => {
		expect(countryName('AT')).toBe('Österreich');
		expect(countryName('de')).toBe('Deutschland');
	});

	it('nennt alles andere unbekannt', () => {
		for (const code of ['XX', '', null, 'T1', 'DEU']) expect(countryName(code)).toBe('Unbekannt');
	});
});

describe('formatDuration', () => {
	it.each([
		[30, 'unter 1 Min.'],
		[720, '12 Min.'],
		[3720, '1 Std. 2 Min.'],
		[86400 + 7200, '1 Tag 2 Std.'],
		[3 * 86400 + 3600, '3 Tage 1 Std.']
	])('%i s', (seconds, text) => {
		expect(formatDuration(seconds)).toBe(text);
	});
});

describe('memoryShare', () => {
	const runtime = { heap_mb: 96, sys_mb: 200, goroutines: 1, uptime_seconds: 1, go_version: 'go' };

	it('compares the heap with the limit', () => {
		expect(memoryShare({ ...runtime, memory_limit_mb: 384 })).toBe(0.25);
	});

	it('is null without a limit', () => {
		expect(memoryShare(runtime)).toBeNull();
		expect(memoryShare(undefined)).toBeNull();
	});
});

describe('expiryLabel', () => {
	const inDays = (d: number) => new Date(now.getTime() + d * DAY).toISOString();

	it('words each distance', () => {
		expect(expiryLabel(null, now)).toBe('Läuft nicht ab');
		expect(expiryLabel(inDays(0.5), now)).toBe('Läuft heute oder morgen ab');
		expect(expiryLabel(inDays(5), now)).toBe('Läuft in 5 Tagen ab');
		expect(expiryLabel(inDays(30), now)).toContain('Gültig bis');
		expect(expiryLabel(inDays(-2), now)).toContain('Abgelaufen am');
	});
});

describe('attentionItems', () => {
	const ok: SystemStatus = { database: 'ok' };

	it('is empty when all is well', () => {
		expect(attentionItems({ status: ok, invites: [] }, now)).toEqual([]);
		expect(attentionItems({ status: null, invites: [] }, now)).toEqual([]);
	});

	it('puts a database error first', () => {
		const items = attentionItems(
			{
				status: { database: 'error', details: 'timeout' },
				invites: [invite({ expires_at: new Date(now.getTime() + DAY).toISOString() })]
			},
			now
		);
		expect(items.map((i) => i.tone)).toEqual(['critical', 'info']);
		expect(items[0].detail).toBe('timeout');
	});

	it('warns when the memory is nearly full', () => {
		const runtime = { heap_mb: 340, sys_mb: 380, memory_limit_mb: 384, goroutines: 1, uptime_seconds: 1, go_version: 'go' };
		const [item] = attentionItems({ status: { ...ok, runtime }, invites: [] }, now);
		expect(item.id).toBe('memory');
		expect(item.detail).toBe('89 % des Limits belegt');
	});

	it('only reports invites that are still active and end soon', () => {
		const soon = new Date(now.getTime() + DAY).toISOString();
		const later = new Date(now.getTime() + 10 * DAY).toISOString();
		const items = attentionItems(
			{
				status: ok,
				invites: [
					invite({ id: 'later', expires_at: later }),
					invite({ id: 'used', expires_at: soon, status: 'used_up' }),
					invite({ id: 'never' })
				]
			},
			now
		);
		expect(items).toEqual([]);
	});
});
