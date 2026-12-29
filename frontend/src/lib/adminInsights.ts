// Derived values of the admin area: wording, filters and what needs attention.
import { plural, t } from '@lingui/core/macro';
import type {
	AdminInvite,
	AdminUser,
	ModulePermissions,
	ModuleUsageStats,
	SystemRuntime,
	SystemStatus
} from './adminService';
import { locale } from './i18n/language';
import { SELECTABLE_MODULES } from './moduleCatalog';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const INACTIVE_AFTER_DAYS = 30;
const INVITE_ENDING_DAYS = 3;
const MEMORY_WARNING_SHARE = 0.85;

/** Number of modules in the catalog. */
export const MODULE_TOTAL = SELECTABLE_MODULES.length;

export function formatLastActivity(value: string | null | undefined, now: Date = new Date()): string {
	if (!value) return t`Noch nie`;
	const date = new Date(value);
	const diff = now.getTime() - date.getTime();
	const minutes = Math.floor(diff / MINUTE);
	if (minutes < 1) return t`Gerade eben`;
	if (minutes < 60) return t`vor ${minutes} Min.`;
	const hours = Math.floor(diff / HOUR);
	if (hours < 24) return t`vor ${hours} Std.`;
	const days = Math.floor(diff / DAY);
	if (days < 7) return days === 1 ? t`Gestern` : t`vor ${days} Tagen`;
	return date.toLocaleDateString(locale);
}

export function activeModuleCount(perms: ModulePermissions | null | undefined): number {
	if (!perms) return MODULE_TOTAL;
	return SELECTABLE_MODULES.filter((m) => perms[m.key]).length;
}

function activeWithin(user: AdminUser, ms: number, now: Date): boolean {
	if (!user.last_activity) return false;
	return now.getTime() - new Date(user.last_activity).getTime() < ms;
}

export interface UserSummary {
	total: number;
	activeToday: number;
	activeWeek: number;
	admins: number;
}

export function summarizeUsers(users: readonly AdminUser[], now: Date = new Date()): UserSummary {
	return {
		total: users.length,
		activeToday: users.filter((u) => activeWithin(u, DAY, now)).length,
		activeWeek: users.filter((u) => activeWithin(u, 7 * DAY, now)).length,
		admins: users.filter((u) => u.is_admin).length
	};
}

export type UserFilter = 'all' | 'admins' | 'inactive';
export type UserSort = 'activity' | 'name';

export interface UserQuery {
	search: string;
	filter: UserFilter;
	sort: UserSort;
}

/** Filters and sorts the list. Never-active users come last when sorted by activity. */
export function selectUsers(users: readonly AdminUser[], query: UserQuery, now: Date = new Date()): AdminUser[] {
	const search = query.search.trim().toLowerCase();
	const lastSeen = (u: AdminUser) => (u.last_activity ? new Date(u.last_activity).getTime() : 0);
	return users
		.filter((u) => !search || u.username.toLowerCase().includes(search))
		.filter((u) => {
			if (query.filter === 'admins') return u.is_admin;
			if (query.filter === 'inactive') return !activeWithin(u, INACTIVE_AFTER_DAYS * DAY, now);
			return true;
		})
		.sort((a, b) =>
			query.sort === 'name'
				? a.username.localeCompare(b.username, locale)
				: lastSeen(b) - lastSeen(a) || a.username.localeCompare(b.username, locale)
		);
}

// The server counts under these names. Modules that are gone keep the one they had.
const USAGE_NAMES: Record<string, string> = {
	Wetter: t`Wetter`,
	Kurse: t`Kurse`,
	Einkaufsliste: t`Einkaufsliste`,
	Finanzplan: t`Finanzplan`,
	Pollen: t`Pollen`
};

export const usageName = (module: string): string => USAGE_NAMES[module] ?? module;

export interface UsageRow {
	userId: string;
	username: string;
	modules: Record<string, number>;
	total: number;
}

/** One row per user, busiest first. */
export function usageByUser(stats: ModuleUsageStats | null): UsageRow[] {
	const rows = new Map<string, UsageRow>();
	for (const row of stats?.per_user ?? []) {
		const entry = rows.get(row.user_id) ?? { userId: row.user_id, username: row.username, modules: {}, total: 0 };
		entry.modules[row.module] = row.calls;
		entry.total += row.calls;
		rows.set(row.user_id, entry);
	}
	return [...rows.values()].sort((a, b) => b.total - a.total);
}

export function maxUsageCell(rows: readonly UsageRow[]): number {
	return Math.max(1, ...rows.flatMap((r) => Object.values(r.modules)));
}

/** Fill strength of a heatmap cell. The root keeps small values visible next to one huge one. */
export function heatOpacity(calls: number, max: number): number {
	if (calls <= 0) return 0;
	return 0.1 + Math.sqrt(Math.min(calls / max, 1)) * 0.6;
}

export interface RankRow {
	key: string;
	label: string;
	value: number;
	icon?: string;
}

/** Biggest first; everything past `limit` is folded into one row. */
export function foldRanking(rows: readonly RankRow[], limit: number): RankRow[] {
	const sorted = [...rows].sort((a, b) => b.value - a.value);
	if (sorted.length <= limit) return sorted;
	const tail = sorted.slice(limit - 1);
	return [
		...sorted.slice(0, limit - 1),
		{ key: '__rest', label: t`${tail.length} weitere`, value: tail.reduce((sum, r) => sum + r.value, 0) }
	];
}

export function countryFlag(code: string | null | undefined): string {
	if (!code || code === 'XX' || code.length !== 2) return '🌍';
	return String.fromCodePoint(...[...code.toUpperCase()].map((c) => c.charCodeAt(0) + 127397));
}

const REGIONS = new Intl.DisplayNames(locale, { type: 'region' });

/** Name of a country, "Unbekannt" for XX and for what is none */
export function countryName(code: string | null | undefined): string {
	if (!code || !/^[A-Z]{2}$/i.test(code) || code.toUpperCase() === 'XX') return t`Unbekannt`;
	return REGIONS.of(code.toUpperCase()) ?? code;
}

/** Compact duration such as "2 Tage 3 Std." or "12 Min.". */
export function formatDuration(seconds: number): string {
	if (seconds < 60) return t`unter 1 Min.`;
	const days = Math.floor(seconds / 86400);
	const hours = Math.floor((seconds % 86400) / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	if (days > 0) return plural(days, { one: `# Tag ${hours} Std.`, other: `# Tage ${hours} Std.` });
	if (hours > 0) return t`${hours} Std. ${minutes} Min.`;
	return t`${minutes} Min.`;
}

/** Heap against the memory limit (0–1), null without a limit. */
export function memoryShare(runtime: SystemRuntime | null | undefined): number | null {
	if (!runtime?.memory_limit_mb) return null;
	return runtime.heap_mb / runtime.memory_limit_mb;
}

function daysUntil(value: string, now: Date): number {
	return Math.ceil((new Date(value).getTime() - now.getTime()) / DAY);
}

export function expiryLabel(value: string | null, now: Date = new Date()): string {
	if (!value) return t`Läuft nicht ab`;
	const date = new Date(value);
	const short = date.toLocaleDateString(locale);
	if (date.getTime() <= now.getTime()) return t`Abgelaufen am ${short}`;
	const days = daysUntil(value, now);
	if (days <= 1) return t`Läuft heute oder morgen ab`;
	if (days <= 14) return t`Läuft in ${days} Tagen ab`;
	return t`Gültig bis ${short}`;
}

export function activeInvites(invites: readonly AdminInvite[]): AdminInvite[] {
	return invites.filter((i) => i.status === 'active');
}

export type AttentionTone = 'critical' | 'warning' | 'info';

export interface AttentionItem {
	id: string;
	tone: AttentionTone;
	title: string;
	detail: string;
	href: string;
}

const TONE_ORDER: Record<AttentionTone, number> = { critical: 0, warning: 1, info: 2 };

/** What an admin should look at; empty when everything is fine. */
export function attentionItems(
	input: {
		status: SystemStatus | null;
		invites: readonly AdminInvite[];
	},
	now: Date = new Date()
): AttentionItem[] {
	const items: AttentionItem[] = [];

	if (input.status?.database === 'error') {
		items.push({
			id: 'database',
			tone: 'critical',
			title: t`Datenbank nicht erreichbar`,
			detail: input.status.details ?? t`Keine Verbindung`,
			href: '/admin/status'
		});
	}

	const memory = memoryShare(input.status?.runtime);
	if (memory !== null && memory >= MEMORY_WARNING_SHARE) {
		items.push({
			id: 'memory',
			tone: 'warning',
			title: t`Speicher fast voll`,
			detail: t`${Math.round(memory * 100)} % des Limits belegt`,
			href: '/admin/status'
		});
	}

	for (const invite of activeInvites(input.invites)) {
		if (invite.expires_at && daysUntil(invite.expires_at, now) <= INVITE_ENDING_DAYS) {
			items.push({
				id: `invite-${invite.id}`,
				tone: 'info',
				title: invite.label ? t`Einladung „${invite.label}“ läuft bald ab` : t`Einladung ohne Bezeichnung läuft bald ab`,
				detail: expiryLabel(invite.expires_at, now),
				href: '/admin/invites'
			});
		}
	}

	return items.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
}
