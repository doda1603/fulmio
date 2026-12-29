/** All lists at a glance, for the card on the dashboard. */
import type { ShoppingListItem } from './shoppingListService';
import type { Shopper } from './shoppingTrip';

export interface ListOverview {
	/** Null is the default list. */
	id: string | null;
	name: string;
	open: ShoppingListItem[];
	shoppers: Shopper[];
}

export interface OverviewSummary {
	total: number;
	/** Lists with something on them, the fullest first. */
	busy: ListOverview[];
	/** The one list with something on it, otherwise the page decides by itself. */
	href: string;
	/** Others who are out right now, each once. */
	shoppers: Shopper[];
}

export function summarizeLists(lists: ListOverview[], userId: string | undefined): OverviewSummary {
	const busy = lists.filter((list) => list.open.length > 0).sort((a, b) => b.open.length - a.open.length);
	const shoppers = new Map(
		lists.flatMap((list) => list.shoppers).filter((shopper) => shopper.user_id !== userId).map((shopper) => [shopper.user_id, shopper])
	);
	return {
		total: busy.reduce((sum, list) => sum + list.open.length, 0),
		busy,
		href: busy.length === 1 ? `/shopping-list?list=${busy[0].id ?? 'default'}` : '/shopping-list',
		shoppers: [...shoppers.values()]
	};
}
