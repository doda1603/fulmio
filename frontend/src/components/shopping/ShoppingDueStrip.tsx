import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import type { ShoppingListItem } from '$lib/shoppingListService';
import { rhythmLabel, type DueItem } from '$lib/shoppingHabits';
import { Icon } from '../ui/Icon';
import { chip, kicker } from './ui';

interface Props {
	due: DueItem<ShoppingListItem>[];
	onAdd: (items: ShoppingListItem[]) => void;
	onHide: () => void;
}

const relativeFormatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });

function lastBought(at: number): string {
	return relativeFormatter.format(-Math.max(1, Math.round((Date.now() - at) / 86_400_000)), 'day');
}

/** What is bought regularly and will be needed again soon. */
export function ShoppingDueStrip({ due, onAdd, onHide }: Props) {
	if (!due.length) return null;
	return (
		<section className="min-w-0" aria-labelledby="sl-due-title">
			<div className="flex items-center justify-between gap-3">
				<h2 id="sl-due-title" className={`${kicker} m-0`}>
					{t`Bald wieder fällig`}
				</h2>
				<button
					type="button"
					className="-my-1.5 inline-flex h-10 items-center rounded-full px-1 text-xs font-medium text-(--sl-ink-3) transition hover:text-(--sl-ink) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
					onClick={onHide}
				>
					{t`Ausblenden`}
				</button>
			</div>
			{/* One line on phones: the list below must not move when something is added */}
			<ul className="-mx-4 m-0 mt-1 flex list-none gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
				{due.map(({ item, days, lastAt }) => (
					<li key={item.id} className="shrink-0">
						<button
							type="button"
							className={chip(false)}
							onClick={() => onAdd([item])}
							aria-label={t`„${item.name}“ auf die Liste setzen, sonst ${rhythmLabel(days)}, zuletzt ${lastBought(lastAt)}`}
							title={t`Zuletzt ${lastBought(lastAt)}`}
						>
							<Icon name="plus" className="h-4 w-4 text-(--sl-ink-3)" />
							<span className="max-w-44 truncate text-(--sl-ink)">{item.name}</span>
							<span className="text-xs font-normal text-(--sl-ink-3)">{rhythmLabel(days)}</span>
						</button>
					</li>
				))}
				{due.length > 1 && (
					<li className="shrink-0">
						<button type="button" className={chip(false)} onClick={() => onAdd(due.map((entry) => entry.item))}>
							{t`Alle ${due.length} hinzufügen`}
						</button>
					</li>
				)}
			</ul>
		</section>
	);
}
