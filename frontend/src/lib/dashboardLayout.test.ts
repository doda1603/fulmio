import { describe, expect, it } from 'vitest';
import type { ModulePermissions, User } from './authService';
import {
	canSee,
	DEFAULT_ORDER,
	GRID_COLUMNS,
	gridSpanStyles,
	gridWidgets,
	moveByStep,
	moveWidget,
	packRows,
	parseOrder,
	type WidgetId
} from './dashboardLayout';

function rowsOf(ids: WidgetId[], columns: number): number[][] {
	const spans = packRows(ids, columns);
	const rows: number[][] = [];
	let row: number[] = [];
	let used = 0;
	for (const id of ids) {
		const span = spans.get(id) ?? 0;
		row.push(span);
		used += span;
		if (used === columns) {
			rows.push(row);
			row = [];
			used = 0;
		}
	}
	expect(row).toEqual([]);
	return rows;
}

describe('parseOrder', () => {
	it('falls back to the default order', () => {
		expect(parseOrder(undefined)).toEqual(DEFAULT_ORDER);
		expect(parseOrder('')).toEqual(DEFAULT_ORDER);
	});

	it('keeps the stored order and appends new widgets', () => {
		const order = parseOrder('finance_plan,weather');
		expect(order.slice(0, 2)).toEqual(['finance_plan', 'weather']);
		expect(order).toHaveLength(DEFAULT_ORDER.length);
		expect(new Set(order).size).toBe(DEFAULT_ORDER.length);
	});

	it('drops unknown ids and duplicates', () => {
		const order = parseOrder('pulse, crew ,crew');
		expect(order[0]).toBe('crew');
		expect(order).not.toContain('pulse');
		expect(order).toHaveLength(DEFAULT_ORDER.length);
	});
});

describe('moveWidget', () => {
	it('moves forward into the slot of the target', () => {
		expect(moveWidget(['consumption', 'crew', 'courses'], 'consumption', 'courses')).toEqual(['crew', 'courses', 'consumption']);
	});

	it('moves backward into the slot of the target', () => {
		expect(moveWidget(['consumption', 'crew', 'courses'], 'courses', 'consumption')).toEqual(['courses', 'consumption', 'crew']);
	});

	it('leaves the order alone for unknown ids', () => {
		expect(moveWidget(['consumption', 'crew'], 'courses', 'crew')).toEqual(['consumption', 'crew']);
	});
});

describe('moveByStep', () => {
	const order: WidgetId[] = ['weather', 'crew', 'consumption', 'courses'];
	const visible: WidgetId[] = ['consumption', 'courses'];

	it('skips widgets that are not visible', () => {
		expect(moveByStep(order, visible, 'consumption', 1)).toEqual(['weather', 'crew', 'courses', 'consumption']);
	});

	it('stops at both ends', () => {
		expect(moveByStep(order, visible, 'consumption', -1)).toEqual(order);
		expect(moveByStep(order, visible, 'courses', 1)).toEqual(order);
	});
});

describe('packRows', () => {
	const inGrid = DEFAULT_ORDER.filter((id) => id !== 'weather');

	it('fills every row completely on every grid step', () => {
		for (const columns of GRID_COLUMNS) {
			rowsOf(inGrid, columns);
		}
	});

	it('has no holes for any subset of modules', () => {
		// Every combination of widgets: the row check in rowsOf must hold for all of them
		for (let mask = 1; mask < 1 << inGrid.length; mask++) {
			const ids = inGrid.filter((_, i) => mask & (1 << i));
			for (const columns of GRID_COLUMNS) rowsOf(ids, columns);
		}
	});

	it('stretches a single widget over the whole row', () => {
		expect(packRows(['crew'], 6).get('crew')).toBe(6);
	});

	it('keeps the order of the user: a wide widget closes the row instead of moving up', () => {
		expect(rowsOf(['consumption', 'courses', 'crew'], 3)).toEqual([[2, 1], [3]]);
	});

	it('gives free columns to the narrowest widget first', () => {
		expect(rowsOf(['crew', 'consumption'], 4)).toEqual([[2, 2]]);
		expect(rowsOf(['finance_plan', 'crew'], 6)).toEqual([[3, 3]]);
	});

	it('returns nothing for an empty grid', () => {
		expect(packRows([], 4).size).toBe(0);
	});
});

describe('gridSpanStyles', () => {
	it('has one variable per grid step', () => {
		expect(gridSpanStyles(['finance_plan', 'crew']).get('finance_plan')).toEqual({ '--s2': 2, '--s3': 3, '--s4': 2, '--s6': 3, '--s8': 4 });
	});
});

describe('gridWidgets', () => {
	const all: ModulePermissions = { weather: true, courses: true, shopping_list: true, forex: true, consumption_tracker: true, finance_plan: true, crew: true };
	const user = (more: Partial<User>): User => ({ id: 'u', username: 'u', ...more });

	it('leaves out weather and what the account does not see, in the given order', () => {
		const one = user({ module_permissions: all, effective_modules: { ...all, crew: false, courses: false } });
		expect(gridWidgets(['forex', 'weather', 'crew', 'consumption', 'courses', 'shopping'], one)).toEqual(['forex', 'consumption', 'shopping']);
		expect(canSee(one, 'weather')).toBe(true);
	});

	it('takes the permissions of older answers, and shows everything without any', () => {
		expect(canSee(user({ module_permissions: { ...all, forex: false } }), 'forex')).toBe(false);
		expect(gridWidgets(DEFAULT_ORDER, user({}))).toHaveLength(DEFAULT_ORDER.length - 1);
		expect(gridWidgets(DEFAULT_ORDER, null)).toEqual([]);
	});
});
