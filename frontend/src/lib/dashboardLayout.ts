// Layout of the dashboard: which widgets exist, in which order, and how many
// grid columns each one takes per screen size. Weather is part of the order
// (the navigation sorts by it) but is shown in the hero instead of the grid.

import type { ModulePermissions, User } from './authService';

export type WidgetId =
	| 'weather'
	| 'shopping'
	| 'courses'
	| 'forex'
	| 'consumption'
	| 'finance_plan'
	| 'crew';

export const DEFAULT_ORDER: readonly WidgetId[] = [
	'weather',
	'crew',
	'finance_plan',
	'shopping',
	'consumption',
	'courses',
	'forex'
];

/** Columns of the grid per step, smallest screen first. Mirrored in WidgetGrid.module.css. */
export const GRID_COLUMNS = [2, 3, 4, 6, 8] as const;

/** Preferred width in columns. */
const WIDGET_SPAN: Record<WidgetId, number> = {
	weather: 2,
	shopping: 2,
	courses: 1,
	consumption: 1,
	finance_plan: 2,
	crew: 2,
	forex: 1
};

const MODULE_OF: Record<WidgetId, keyof ModulePermissions> = {
	weather: 'weather',
	shopping: 'shopping_list',
	courses: 'courses',
	forex: 'forex',
	consumption: 'consumption_tracker',
	finance_plan: 'finance_plan',
	crew: 'crew'
};

/** Whether the account sees a widget: allowed by the admin and switched on by the user. */
export function canSee(user: User | null, id: WidgetId): boolean {
	if (!user) return false;
	const permissions = user.effective_modules ?? user.module_permissions;
	return permissions?.[MODULE_OF[id]] !== false;
}

/** Widgets of the grid. Weather has its place in the hero. */
export function gridWidgets(order: readonly WidgetId[], user: User | null): WidgetId[] {
	return order.filter((id) => id !== 'weather' && canSee(user, id));
}

/** Reads the stored order. Unknown ids are dropped, new widgets are appended. */
export function parseOrder(stored: string | null | undefined): WidgetId[] {
	const known = new Set<string>(DEFAULT_ORDER);
	const seen = new Set<WidgetId>();
	for (const raw of (stored ?? '').split(',')) {
		const id = raw.trim();
		if (known.has(id)) seen.add(id as WidgetId);
	}
	return [...seen, ...DEFAULT_ORDER.filter((id) => !seen.has(id))];
}

/** Puts `id` into the slot of `target`; the widgets in between move up by one. */
export function moveWidget(order: readonly WidgetId[], id: WidgetId, target: WidgetId): WidgetId[] {
	const from = order.indexOf(id);
	const to = order.indexOf(target);
	if (from < 0 || to < 0 || from === to) return [...order];
	const next = [...order];
	next.splice(from, 1);
	next.splice(to, 0, id);
	return next;
}

/** Moves `id` one step among the visible widgets, for the arrow keys. */
export function moveByStep(
	order: readonly WidgetId[],
	visible: readonly WidgetId[],
	id: WidgetId,
	step: 1 | -1
): WidgetId[] {
	const target = visible[visible.indexOf(id) + step];
	return target ? moveWidget(order, id, target) : [...order];
}

/**
 * Fills the grid row by row in the given order. A widget that no longer fits
 * starts a new row and the unused columns go to the narrowest widgets of the
 * finished row, so the grid has no holes whichever modules are switched on.
 */
export function packRows(ids: readonly WidgetId[], columns: number): Map<WidgetId, number> {
	const spans = new Map<WidgetId, number>();
	let row: WidgetId[] = [];
	let used = 0;

	const closeRow = () => {
		for (let free = columns - used; free > 0 && row.length > 0; free--) {
			const narrowest = row.reduce((a, b) => ((spans.get(b) ?? 0) < (spans.get(a) ?? 0) ? b : a));
			spans.set(narrowest, (spans.get(narrowest) ?? 0) + 1);
		}
		row = [];
		used = 0;
	};

	for (const id of ids) {
		const span = Math.min(WIDGET_SPAN[id], columns);
		if (used + span > columns) closeRow();
		spans.set(id, span);
		row.push(id);
		used += span;
	}
	closeRow();
	return spans;
}

/** One `--s<columns>` span per grid step, read by `.cell` in WidgetGrid.module.css. */
export function gridSpanStyles(ids: readonly WidgetId[]): Map<WidgetId, Record<`--s${number}`, number>> {
	const perStep = GRID_COLUMNS.map((columns) => ({ columns, spans: packRows(ids, columns) }));
	return new Map(ids.map((id) => [id, Object.fromEntries(perStep.map(({ columns, spans }) => [`--s${columns}`, spans.get(id) ?? 1]))]));
}
