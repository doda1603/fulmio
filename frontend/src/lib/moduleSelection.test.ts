import { describe, expect, it } from 'vitest';
import type { ModulePermissions } from './authService';
import { SELECTABLE_MODULES } from './moduleCatalog';
import {
	activeCount,
	changedKeys,
	isAllowed,
	lockedModules,
	MODULE_ENTRIES,
	SECTORS,
	sectorGroups,
	selectionFrom,
	withAll
} from './moduleSelection';

const allOn = selectionFrom(undefined);
const keys = MODULE_ENTRIES.map((m) => m.key);

function perms(off: (keyof ModulePermissions)[]): ModulePermissions {
	return Object.fromEntries(keys.map((k) => [k, !off.includes(k)])) as unknown as ModulePermissions;
}

describe('MODULE_ENTRIES', () => {
	it('lists every selectable module once', () => {
		expect(new Set(keys).size).toBe(keys.length);
		expect(keys).toEqual(SELECTABLE_MODULES.map((m) => m.key));
	});

	it('puts every module into a known sector with a short line', () => {
		const sectors = new Set(SECTORS.map((s) => s.key));
		for (const m of MODULE_ENTRIES) {
			expect(sectors.has(m.sector), m.key).toBe(true);
			expect(m.tagline.length, m.key).toBeGreaterThan(10);
			expect(m.tagline.length, m.key).toBeLessThanOrEqual(60);
		}
	});
});

describe('permissions', () => {
	it('allows everything without a list, and a missing entry', () => {
		expect(isAllowed(undefined, 'forex')).toBe(true);
		expect(isAllowed({ weather: true }, 'forex')).toBe(true);
		expect(isAllowed({ forex: false }, 'forex')).toBe(false);
	});

	it('groups only allowed modules and drops empty sectors', () => {
		const groups = sectorGroups(perms(['forex']));
		expect(groups.map((g) => g.sector.key)).toEqual(['alltag', 'geld']);
		expect(groups.flatMap((g) => g.modules.map((m) => m.key))).not.toContain('forex');
		expect(groups.find((g) => g.sector.key === 'geld')?.modules.map((m) => m.key)).toEqual([
			'finance_plan',
			'courses'
		]);
		expect(groups.find((g) => g.sector.key === 'alltag')?.modules.map((m) => m.key)).toEqual([
			'weather',
			'crew',
			'shopping_list',
			'consumption_tracker'
		]);
	});

	it('offers locked modules to ask for', () => {
		expect(lockedModules(perms(['finance_plan', 'courses'])).map((m) => m.key)).toEqual([
			'finance_plan',
			'courses'
		]);
		expect(lockedModules(undefined)).toEqual([]);
	});
});

describe('selection', () => {
	it('fills in missing entries as chosen', () => {
		const sel = selectionFrom({ weather: false } as Partial<ModulePermissions>);
		expect(sel.weather).toBe(false);
		expect(sel.finance_plan).toBe(true);
		expect(Object.keys(sel)).toHaveLength(keys.length);
	});

	it('counts only allowed modules', () => {
		const p = perms(['forex', 'courses']);
		const sel = { ...allOn, weather: false, forex: true };
		expect(activeCount(sel, p)).toEqual({ active: keys.length - 3, allowed: keys.length - 2 });
	});

	it('finds the changes among allowed modules', () => {
		const p = perms(['forex']);
		const after = { ...allOn, weather: false, crew: false, forex: false };
		expect(changedKeys(allOn, after, p)).toEqual(['weather', 'crew']);
		expect(changedKeys(allOn, allOn, p)).toEqual([]);
	});

	it('switches all allowed modules and leaves locked ones alone', () => {
		const p = perms(['forex']);
		const off = withAll({ ...allOn, forex: true }, p, false);
		expect(off.weather).toBe(false);
		expect(off.forex).toBe(true);
		expect(withAll(off, p, true).weather).toBe(true);
	});
});
