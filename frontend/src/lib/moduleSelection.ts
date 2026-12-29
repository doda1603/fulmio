import { t } from '@lingui/core/macro';
import type { ModulePermissions } from './authService';
import type { IconName } from './icons/glyphs';
import { SELECTABLE_MODULES } from './moduleCatalog';

/**
 * Module selection (/modules): which modules an account sees. Allowed are those an admin
 * enables (`module_permissions`), visible are those the user picks from them (`enabled_modules`).
 */

export type ModuleKey = keyof ModulePermissions;

export type SectorKey = 'alltag' | 'geld';

export interface Sector {
	key: SectorKey;
	nr: string;
	label: string;
	/** Neon color as `r g b` */
	hue: string;
}

export const SECTORS: readonly Sector[] = [
	{ key: 'alltag', nr: '01', label: t`Alltag`, hue: '0 229 255' },
	{ key: 'geld', nr: '02', label: t`Geld & Märkte`, hue: '255 214 10' }
];

// Record: a new module is a type error until it has a sector here
const SECTOR_OF: Record<ModuleKey, SectorKey> = {
	weather: 'alltag',
	shopping_list: 'alltag',
	consumption_tracker: 'alltag',
	crew: 'alltag',
	finance_plan: 'geld',
	courses: 'geld',
	forex: 'geld'
};

export interface ModuleEntry {
	key: ModuleKey;
	name: string;
	glyph: IconName;
	tagline: string;
	sector: SectorKey;
}

/** All modules in catalog order. */
export const MODULE_ENTRIES: readonly ModuleEntry[] = SELECTABLE_MODULES.map((m) => ({
	key: m.key,
	name: m.name,
	glyph: m.glyph,
	tagline: m.tagline,
	sector: SECTOR_OF[m.key]
}));

type Permissions = Partial<ModulePermissions> | null | undefined;

/** Without a permission list everything is allowed, likewise with a missing entry (as before). */
export function isAllowed(permissions: Permissions, key: ModuleKey): boolean {
	return !permissions || permissions[key] !== false;
}

/** Selected is whatever is not explicitly deselected. */
export function isEnabled(enabled: Permissions, key: ModuleKey): boolean {
	return !enabled || enabled[key] !== false;
}

export interface SectorGroup {
	sector: Sector;
	modules: ModuleEntry[];
}

/** Allowed modules per sector, empty sectors are dropped. */
export function sectorGroups(permissions: Permissions): SectorGroup[] {
	return SECTORS.map((sector) => ({
		sector,
		modules: MODULE_ENTRIES.filter((m) => m.sector === sector.key && isAllowed(permissions, m.key))
	})).filter((g) => g.modules.length > 0);
}

/** Modules without permission that an admin could unlock. */
export function lockedModules(permissions: Permissions): ModuleEntry[] {
	return MODULE_ENTRIES.filter((m) => !isAllowed(permissions, m.key));
}

/** Complete selection from what the server returns; missing entries count as selected. */
export function selectionFrom(enabled: Permissions): ModulePermissions {
	return Object.fromEntries(MODULE_ENTRIES.map((m) => [m.key, isEnabled(enabled, m.key)])) as unknown as ModulePermissions;
}

/** Active and allowed modules, for the counter. */
export function activeCount(selection: ModulePermissions, permissions: Permissions): { active: number; allowed: number } {
	const allowed = MODULE_ENTRIES.filter((m) => isAllowed(permissions, m.key));
	return { active: allowed.filter((m) => selection[m.key]).length, allowed: allowed.length };
}

/** Allowed modules that differ between two selections. */
export function changedKeys(a: ModulePermissions, b: ModulePermissions, permissions: Permissions): ModuleKey[] {
	return MODULE_ENTRIES.filter((m) => isAllowed(permissions, m.key) && !!a[m.key] !== !!b[m.key]).map((m) => m.key);
}

/** All allowed modules on or off; locked ones stay as they are. */
export function withAll(selection: ModulePermissions, permissions: Permissions, on: boolean): ModulePermissions {
	const next = { ...selection };
	for (const m of MODULE_ENTRIES) if (isAllowed(permissions, m.key)) next[m.key] = on;
	return next;
}
