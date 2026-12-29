import { describe, expect, it } from 'vitest';
import type { ShoppingListItem } from './shoppingListService';
import { summarizeLists, type ListOverview } from './shoppingOverview';

const open = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `${i}` }) as ShoppingListItem);
const list = (id: string | null, count: number, shoppers: string[] = []): ListOverview => ({
	id, name: id ?? 'Meine Liste', open: open(count), shoppers: shoppers.map((user_id) => ({ user_id, username: user_id, since: '' }))
});

describe('summarizeLists', () => {
	it('zählt alle Listen, nicht nur die Standardliste', () => {
		const summary = summarizeLists([list(null, 0), list('wg', 3)], 'ich');
		expect(summary).toMatchObject({ total: 3, href: '/shopping-list?list=wg' });
	});
	it('stellt die vollste Liste nach vorn und überlässt die Wahl der Seite', () => {
		const summary = summarizeLists([list(null, 2), list('a', 0), list('wg', 5)], 'ich');
		expect(summary.busy.map((entry) => entry.id)).toEqual(['wg', null]);
		expect(summary.href).toBe('/shopping-list');
	});
	it('öffnet die Standardliste ausdrücklich, sonst käme die zuletzt offene', () => {
		expect(summarizeLists([list(null, 1), list('wg', 0)], 'ich').href).toBe('/shopping-list?list=default');
	});
	it('nennt jeden, der unterwegs ist, einmal und nie einen selbst', () => {
		expect(summarizeLists([list(null, 1, ['ben', 'ich']), list('wg', 0, ['ben'])], 'ich').shoppers.map((s) => s.user_id)).toEqual(['ben']);
	});
	it('ist leer, wenn nirgends etwas offen ist', () => {
		expect(summarizeLists([list(null, 0)], 'ich')).toMatchObject({ total: 0, busy: [], href: '/shopping-list' });
	});
});
