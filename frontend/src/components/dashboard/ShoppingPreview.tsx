import { plural, t } from '@lingui/core/macro';
import { currentUser } from '$lib/authService';
import { useLoaded } from '$lib/react/useLoaded';
import { useStore } from '$lib/react/useStore';
import { summarizeLists, type ListOverview } from '$lib/shoppingOverview';
import { loadShoppingOverview } from '$lib/shoppingSync';
import { shoppersLine } from '$lib/shoppingTrip';
import { Icon } from '../ui/Icon';
import { CountUp } from './CountUp';
import { caption, figure, placeholder, unit } from './ui';
import { WidgetCard } from './WidgetCard';

const SHOWN_ITEMS = 6;
const SHOWN_LISTS = 3;

const openOn = (total: number, list: string) => t`${plural(total, { one: 'Artikel offen', other: 'Artikel offen' })} auf „${list}“`;

export function ShoppingPreview() {
	const user = useStore(currentUser);
	const defaultName = user?.is_admin || user?.shares_default_list ? t`Gemeinsame Liste` : t`Meine Liste`;
	const { data, pending } = useLoaded('lists', () => loadShoppingOverview(defaultName));
	const lists = data ?? [];
	const { total, busy, shoppers, href } = summarizeLists(lists, user?.id);
	const only = busy.length === 1 ? busy[0] : null;

	return (
		<WidgetCard href={href} title={t`Einkaufsliste`} module="shopping_list" accent="lime">
			{pending ? (
				<>
					<div className={`${placeholder} h-8 w-24`} />
					<div className={`${placeholder} mt-3 h-6 w-full`} />
				</>
			) : (
				<>
					{total > 0 ? (
						<p className="m-0 flex items-baseline gap-1.5">
							<span className={figure}>
								<CountUp value={total} />
							</span>
							<span className={`${unit} min-w-0 truncate`}>{only?.id ? openOn(total, only.name) : plural(total, { one: 'Artikel offen', other: 'Artikel offen' })}</span>
						</p>
					) : (
						<p className="m-0 flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-gray-100">
							<span className="flex h-6 w-6 items-center justify-center rounded-full bg-lime-500 text-white" aria-hidden="true">
								<Icon name="check" className="h-3.5 w-3.5" />
							</span>
							{t`Alles erledigt`}
						</p>
					)}

					{shoppers.length > 0 && (
						<p className="m-0 mt-2 flex items-center gap-1.5 text-sm font-semibold text-lime-700 dark:text-lime-300">
							<Icon name="shopping-cart-simple" className="h-4 w-4 shrink-0" />
							<span className="min-w-0">{shoppersLine(shoppers)}</span>
						</p>
					)}

					{only ? (
						<OpenItems list={only} />
					) : total > 0 ? (
						<BusyLists lists={busy} />
					) : (
						<p className={`${caption} m-0 mt-1`}>{lists.length > 1 ? t`Auf keiner deiner Listen steht etwas` : t`Die Liste ist leer`}</p>
					)}
				</>
			)}
		</WidgetCard>
	);
}

function OpenItems({ list: { open } }: { list: ListOverview }) {
	return (
		<ul className="m-0 mt-3 flex list-none flex-wrap gap-1.5 p-0">
			{open.slice(0, SHOWN_ITEMS).map((item) => (
				<li key={item.id} className="cy-pill max-w-[10rem] truncate bg-lime-100 px-2.5 py-1 text-xs font-medium text-lime-900 dark:bg-lime-500/15 dark:text-lime-100">
					{item.name}
				</li>
			))}
			{open.length > SHOWN_ITEMS && <li className="cy-pill px-1.5 py-1 text-xs font-semibold text-gray-600 dark:text-gray-300">+{open.length - SHOWN_ITEMS}</li>}
		</ul>
	);
}

function BusyLists({ lists }: { lists: ListOverview[] }) {
	const more = lists.length - SHOWN_LISTS;
	return (
		<>
			<ul className="m-0 mt-3 flex list-none flex-col gap-1.5 p-0">
				{lists.slice(0, SHOWN_LISTS).map((list) => (
					<li key={list.id} className="flex items-baseline gap-2 text-sm">
						<span className="w-5 shrink-0 text-right font-semibold tabular-nums text-lime-700 dark:text-lime-300">{list.open.length}</span>
						<span className="min-w-0 truncate">
							<span className="font-medium text-gray-900 dark:text-gray-100">{list.name}</span>{' '}
							<span className="text-gray-600 dark:text-gray-400">
								{list.open
									.slice(0, 4)
									.map((item) => item.name)
									.join(', ')}
							</span>
						</span>
					</li>
				))}
			</ul>
			{more > 0 && <p className={`${caption} m-0 mt-1.5`}>{plural(more, { one: 'und eine weitere Liste', other: 'und # weitere Listen' })}</p>}
		</>
	);
}
